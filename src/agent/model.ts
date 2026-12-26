// 模型闸口：所有模型请求只有这一个出口。领号、超时、重试、换备用模型、记日志都在这里。
import type { BaseMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";
import { ChatDeepSeek } from "@langchain/deepseek";
import { AIMessage, HumanMessage, SystemMessage } from "langchain";
import { type Caller, type JsonRequest, type ModelGate, ModelsDownError, type ModelUse, StoppedError } from "../shared/contracts";
import type { RunLog, RunStep } from "../shared/types";
import { stamp } from "./dates";
import { ASK_ADMIN, BAD_ANSWER, BUSY, isStopped } from "./errors";
import { formatNote, readJson } from "./json";
import { FLASH, PRO, yuanFor } from "./prices";
import { sharedSlots, Slots } from "./slots";

export { FLASH, PRO };

/** 量大又简单的用快的那个，要动脑筋的用强的那个 */
export const PRIMARY: Record<ModelUse, string> = { 看图: FLASH, 分项目: FLASH, 读: FLASH, 挑错: FLASH, 摘要: FLASH, 合并: PRO, 起草: PRO, 回答: PRO };
const STEP: Record<ModelUse, RunStep | null> = { 看图: "转文字", 分项目: "分项目", 读: "读", 挑错: "检查", 摘要: null, 合并: "合并", 起草: "起草", 回答: null };

const TRIES_EACH = 2;
const LONGEST_REPLY = 8_000;
/** 要求只回 json。提示词里没有 json 这个词，DeepSeek 会报错 */
const JSON_ONLY = { response_format: { type: "json_object" } };
/** 带工具时也这样要求：不然它会先写一大段自言自语再写答案，慢好几倍，还常常写坏格式 */
const wantsJson = (messages: BaseMessage[]) => messages.some(m => /json/i.test(m.text));

/** SDK 的计时把排队的时间也算进去，所以让它几乎不超时，由我们在真正发出去之后自己计时 */
const NEVER = 86_400_000;

export interface RequestInfo {
  use: ModelUse;
  model: string;
  visitorId: string;
}

export type Send = (url: string, init: RequestInit, info: RequestInfo) => Promise<Response>;

export interface GateOptions {
  /** 不给就在用到的时候读环境变量 DEEPSEEK_API_KEY */
  apiKey?: string;
  /** 全站最多同时几个，不给就读环境变量 MODEL_MAX */
  max?: number;
  /** 一个访客最多同时几个，不给就读环境变量 MODEL_MAX_PER_VISITOR */
  maxPerVisitor?: number;
  /** 发出去多久没答完算超时 */
  timeoutMs?: number;
  /** 第一次重试前等多久，之后每次翻倍 */
  waitMs?: number;
  /** 真正发请求的函数，测试时换成假的 */
  send?: Send;
  /** 花钱的上限，见 Store.spend。不给就不管 */
  spend?: (yuan?: number) => string | null;
}

/** 这一次没成。message 是原话，只写进日志；tell 是给使用者看的，只有三种 */
class Trouble extends Error {
  constructor(message: string, readonly tell = BUSY, readonly next: "等一下再试" | "马上再试" | "换模型" = "等一下再试") {
    super(message);
  }
}

interface Attempt {
  use: ModelUse;
  model: string;
  /** 第几次。主模型是 1、2，备用模型是 3、4 */
  tries: number;
  caller: Caller;
  longest: number;
}

type Question = Pick<Attempt, "use" | "caller"> & { longest?: number };

/** 一次请求花了多久、用了多少字、出了什么事。SDK 会把错误换成自己的样子，所以由我们自己记 */
interface Trip {
  ms: number | null;
  tokens: RunLog["tokens"];
  error: Error | null;
}

const isBackup = (a: Attempt) => a.model !== PRIMARY[a.use];

/** 只有 flash 能看图，所以看图没有备用 */
function plan(use: ModelUse): { model: string; tries: number }[] {
  const primary = PRIMARY[use];
  const models = use === "看图" ? [primary] : [primary, primary === FLASH ? PRO : FLASH];
  return models.flatMap(model => Array<string>(TRIES_EACH).fill(model)).map((model, i) => ({ model, tries: i + 1 }));
}

const limit = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

export function openGate(options: GateOptions = {}): ModelGate {
  const max = options.max ?? limit("MODEL_MAX", 100);
  const maxPerVisitor = options.maxPerVisitor ?? limit("MODEL_MAX_PER_VISITOR", 20);
  const ownLimits = options.max !== undefined || options.maxPerVisitor !== undefined;
  const slots = ownLimits ? new Slots(max, maxPerVisitor) : sharedSlots(max, maxPerVisitor);
  const send: Send = options.send ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? 120_000;
  const waitMs = options.waitMs ?? 1_000;
  const key = () => (options.apiKey ?? process.env.DEEPSEEK_API_KEY ?? "").trim();

  /** 日志会显示在网页上，不能带出 Key */
  const hideKey = (text: string) => (key() ? text.replaceAll(key(), "***") : text).replace(/sk-[\w-]{4,}/g, "***");

  function note(a: Attempt, trip: Trip, trouble: string | null) {
    const how = isBackup(a) ? "，主模型不行，换了备用模型" : a.tries > 1 ? `，第 ${a.tries} 次` : "";
    a.caller.log?.({
      at: stamp(),
      step: STEP[a.use],
      text: hideKey(trouble ? `${a.use}没成${how}：${trouble}` : `${a.use}好了${how}`),
      model: a.model,
      tries: a.tries,
      usedFallback: isBackup(a),
      ms: trip.ms,
      tokens: trip.tokens,
    });
  }

  /** 模型对象发的每个请求都要经过这里：先领号，再计时发出去，整个回答读完才还号 */
  const door = (a: Attempt, trip: Trip) => async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    let release = () => {};
    let started = 0;
    // 外面传来的停止信号平时不往下传：整理时已经发出去的要等它做完，结果还要存。提问的结果不用存，停了就真的断开
    const cut = a.caller.cutOnStop ? a.caller.signal : undefined;
    try {
      release = await slots.take(a.caller.visitorId, a.caller.signal);
      // 刚领到号就点了停止：还没发出去，就不发了
      stopIfAsked(a.caller.signal);
      const spentUp = options.spend?.();
      if (spentUp) throw new Trouble("今天的花费到上限了", spentUp, "换模型");
      started = Date.now();
      const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(cut ? [cut] : [])]);
      const res = await send(String(url), { ...init, signal }, { use: a.use, model: a.model, visitorId: a.caller.visitorId });
      const body = await res.text();
      if (!res.ok) throw badStatus(res.status, body);
      const reply = readReply(body);
      // 回答不能用，钱也已经花了，所以先记账再检查
      trip.tokens = tokensOf(reply);
      if (trip.tokens) options.spend?.(yuanFor(a.model, trip.tokens, stamp()));
      checkReply(reply);
      return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
    } catch (e) {
      // 自己断开的那一次读不到用量，对方却可能照样收费，所以按发出去的字数估一笔
      if (cut?.aborted && started && !trip.tokens) options.spend?.(yuanFor(a.model, { input: guessTokens(String(init?.body)), cached: 0, output: 0 }, stamp()));
      trip.error = cut?.aborted ? new StoppedError("已经停止") : explain(e);
      throw trip.error;
    } finally {
      if (started) trip.ms = Date.now() - started;
      release();
    }
  };

  /** 用一个模型问一次，成不成都记一条 */
  async function once<T>(a: Attempt, extra: object, ask: (client: ChatDeepSeek) => Promise<T>): Promise<T> {
    // 假装出错时根本没发请求，所以不记日志，也不用等
    if (a.caller.pretendPrimaryDown && !isBackup(a)) throw new Trouble("503（页面上开了“假装主模型出错”）", BUSY, "马上再试");
    const trip: Trip = { ms: null, tokens: null, error: null };
    try {
      if (!key()) throw new Trouble("还没有填模型的 Key", ASK_ADMIN, "换模型");
      const client = new ChatDeepSeek({
        model: a.model, apiKey: key(), temperature: 0, maxTokens: a.longest, maxRetries: 0, timeout: NEVER,
        modelKwargs: { thinking: { type: "disabled" }, ...extra },
        configuration: { fetch: door(a, trip) },
      });
      const answer = await ask(client);
      note(a, trip, null);
      return answer;
    } catch (e) {
      const error = trip.error ?? explain(e);
      // 停止的不记：多半还没发出去，发出去了的也是我们自己断开的，不是它没答成
      if (!isStopped(error)) note(a, trip, error.message);
      throw error;
    }
  }

  /** 按顺序试，越等越久。都不行才抛 ModelsDownError */
  async function tryInTurn<T>({ use, caller, longest = LONGEST_REPLY }: Question, steps: { model: string; tries: number }[], ask: (a: Attempt) => Promise<T>): Promise<T> {
    let tell = "";
    let useless = "";
    for (const [i, step] of steps.entries()) {
      if (step.model === useless) continue;
      stopIfAsked(caller.signal);
      try {
        return await ask({ use, caller, longest, ...step });
      } catch (e) {
        if (!(e instanceof Trouble)) throw e;
        tell = e.tell;
        if (e.next === "换模型") useless = step.model;
        else if (e.next === "等一下再试" && i < steps.length - 1) await pause(waitMs * 2 ** i * (1 + Math.random() / 2), caller.signal);
      }
    }
    throw new ModelsDownError(tell);
  }

  return {
    async json<T>(req: JsonRequest<T>, caller: Caller): Promise<T> {
      const question = [new SystemMessage(`${req.system}\n\n${formatNote(req.schema)}`), new HumanMessage({ content: withImages(req) })];
      let lastMistake: BaseMessage[] = [];
      return tryInTurn({ use: req.use, caller, longest: req.longest }, plan(req.use), a =>
        once(a, JSON_ONLY, async client => {
          const reply = await client.invoke([...question, ...lastMistake]);
          const read = readJson(reply.text, req.schema);
          if (read.ok) return read.value;
          // 把上次的回答和错在哪一起给它看，比只说"再来一次"管用
          lastMistake = [new AIMessage(reply.text), new HumanMessage(`这个回答不能用：\n${read.problem}\n请改好，重新输出完整的 json。`)];
          throw new Trouble(`回答的格式不对：${read.problem.slice(0, 200)}`, BAD_ANSWER);
        }));
    },

    chat(use: ModelUse, caller: Caller, longest?: number) {
      const steps = plan(use);
      const through = (model: string) => new GateChat(model, (messages, opts, run) =>
        tryInTurn({ use, caller, longest }, steps.filter(s => s.model === model), a =>
          once(a, wantsJson(messages) ? JSON_ONLY : {}, client => client._generate(messages, { ...opts, signal: undefined }, run))));
      return { primary: through(PRIMARY[use]), backup: through(steps.at(-1)!.model) };
    },
  };
}

type Generate = ChatDeepSeek["_generate"];

/** 给 createAgent 用的模型对象。它自己不会发请求，每次都交给闸口 */
class GateChat extends ChatDeepSeek {
  constructor(model: string, private readonly ask: (...args: Parameters<Generate>) => Promise<ChatResult>) {
    super({
      model, apiKey: "filled-in-by-gate", disableStreaming: true,
      configuration: { fetch: () => Promise.reject(new Error("模型请求必须经过闸口")) },
    });
  }

  override _generate(...args: Parameters<Generate>): Promise<ChatResult> {
    return this.ask(...args);
  }
}

export function stopIfAsked(signal?: AbortSignal) {
  if (signal?.aborted) throw new StoppedError("已经停止");
}

/** 等待的时候点了停止，马上停，不等到时间到 */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(new StoppedError("已经停止"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

function withImages(req: JsonRequest<unknown>) {
  const pictures = (req.images ?? []).map(i => ({ type: "image_url" as const, image_url: { url: `data:${i.mime};base64,${i.base64}` } }));
  return pictures.length ? [{ type: "text" as const, text: req.user }, ...pictures] : req.user;
}

/** 限流和对方出错，等一等可能就好；Key 不对、余额不足，同一个模型再问也没用 */
function badStatus(status: number, body: string): Trouble {
  const known: Record<number, string> = { 401: "Key 不对", 402: "余额不足", 408: "超时", 429: "请求太多，被限流", 503: "对方太忙", 504: "超时" };
  const mayRecover = status === 408 || status === 429 || status >= 500;
  const text = `${status} ${known[status] ?? (mayRecover ? "对方出错" : `请求被拒绝 ${body.slice(0, 200)}`)}`;
  if (mayRecover) return new Trouble(text);
  return new Trouble(text, [401, 402, 403].includes(status) ? ASK_ADMIN : BAD_ANSWER, "换模型");
}

interface ReplyBody {
  choices?: { finish_reason?: string; message?: { content?: string | null; tool_calls?: unknown[] } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_cache_hit_tokens?: number };
}

/** 这几种结尾说明回答不完整，不能当成答好了：原话、给使用者看的、接下来怎么办。写到头的，多半是失控了，同一个模型再问还是那样，又要花一遍钱 */
const UNFINISHED: Record<string, ConstructorParameters<typeof Trouble>> = {
  length: ["回答太长，被截断了", BAD_ANSWER, "换模型"], content_filter: ["回答被内容审查拦下了", BAD_ANSWER],
  insufficient_system_resource: ["对方资源不够，中途停了", BUSY], aborted: ["对方中途停了", BUSY],
};

function readReply(body: string): ReplyBody {
  try {
    return JSON.parse(body) as ReplyBody;
  } catch {
    throw new Trouble("回答读不出来");
  }
}

/** 一个汉字约 0.6 个 token，别的字符约 0.3 个 */
const guessTokens = (body: string) => Math.ceil([...body].reduce((sum, c) => sum + (c > "\u2e7f" ? 0.6 : 0.3), 0));

const tokensOf = ({ usage: u }: ReplyBody): RunLog["tokens"] =>
  u ? { input: u.prompt_tokens ?? 0, cached: u.prompt_cache_hit_tokens ?? 0, output: u.completion_tokens ?? 0 } : null;

/** 回答完不完整 */
function checkReply(reply: ReplyBody): void {
  const choice = reply.choices?.[0];
  const cutOff = UNFINISHED[choice?.finish_reason ?? ""];
  if (cutOff) throw new Trouble(...cutOff);
  // JSON 模式偶尔会回一串空格，也算空回答
  if (!choice?.message?.content?.trim() && !choice?.message?.tool_calls?.length) throw new Trouble("空回答", BAD_ANSWER);
}

/** 把各种报错换成一句看得懂的话。停止不是出错，原样留着 */
function explain(e: unknown): Error {
  if (e instanceof Trouble || isStopped(e)) return e as Error;
  const error = e as Error;
  if (error?.name === "TimeoutError" || error?.name === "AbortError") return new Trouble("超时");
  return new Trouble(`连不上或读不出来：${String(error?.message ?? e).slice(0, 200)}`);
}
