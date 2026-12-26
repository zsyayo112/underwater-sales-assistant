// 一次整理里问模型的两种方式：直接问，和带着工具问。每问一次都先看存过没有，存过就不再发请求。
import { AIMessage, createAgent, createMiddleware, HumanMessage, modelFallbackMiddleware, toolCallLimitMiddleware } from "langchain";
import type { Caller, ModelGate, PipelineHooks, PipelineInput } from "../shared/contracts";
import type { Material, RunStep } from "../shared/types";
import { compareTime, stamp } from "./dates";
import { isBadAnswer, isStopped, isUsedUp, realError, worst } from "./errors";
import { formatNote, readJson } from "./json";
import { stopIfAsked } from "./model";
import { OWNER } from "./names";
import { type Ask, PROMPT_VERSION } from "./prompts";
import { fingerprint } from "./text";
import type { Toolbox } from "./tools";

type Once = PipelineHooks["once"];

/** 问模型要用到的东西 */
export interface Desk {
  gate: ModelGate;
  caller: Caller;
  once: Once;
}

/** 一次整理从头到尾都要用的东西，每一步都拿得到 */
export interface Run extends Desk {
  input: PipelineInput;
  /** 没去掉的材料 */
  materials: Material[];
  /** 进度条：这一步一共几件，做完一件加一 */
  begin(step: RunStep, total: number): void;
  tick(step: RunStep): void;
  /** 不是模型请求、但值得让人知道的事 */
  note(step: RunStep, text: string): void;
}

export function openRun(input: PipelineInput, hooks: PipelineHooks, gate: ModelGate): Run {
  const caller: Caller = { visitorId: input.visitorId, pretendPrimaryDown: input.pretendPrimaryDown, signal: hooks.signal, log: entry => hooks.log(entry) };
  const progress = new Map<RunStep, { done: number; total: number }>();
  const report = (step: RunStep, now: { done: number; total: number }) => {
    progress.set(step, now);
    hooks.progress({ step, ...now });
  };
  return {
    input, gate, caller,
    materials: input.materials.filter(m => !m.removed),
    once: (key, make) => hooks.once(key, make),
    begin: (step, total) => report(step, { done: 0, total }),
    tick: step => {
      const { done, total } = progress.get(step) ?? { done: 0, total: 1 };
      report(step, { done: Math.min(done + 1, total), total });
    },
    note: (step, text) => hooks.log({ at: stamp(), step, text, model: null, tries: 1, usedFallback: false, ms: null, tokens: null }),
  };
}

/**
 * 材料里最近的时间，当作"今天"来换算日期。都没写时间，就用加进来的时间。
 * 不能用页面上的"现在"：它每次都不一样，写进提示词就等于每次都要重新问一遍。
 */
export function latestTime(materials: Material[]): string {
  const latest = (times: (string | null)[]) => times.filter(t => t !== null).sort(compareTime).at(-1);
  return latest(materials.map(m => m.time)) ?? latest(materials.map(m => m.addedAt)) ?? stamp(0);
}

let line: Promise<void> = Promise.resolve();
/**
 * 排队等轮到自己，前后两个之间让一让。好几个人同时整理，几千件事挤在一口气里开始，
 * 网站会连着十几秒顾不上别人的页面。
 */
export const myTurn = (): Promise<void> => (line = line.then(() => new Promise(done => setImmediate(done))));

/**
 * 几件事一起做，等全部有了结果再往下。直接用 Promise.all 的话，有一件出错就往下走了，别的还没存好。
 * 点了停止就算停止；别的错由调用的人看着办。
 */
export async function together<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<(R | Error)[]> {
  const settled = await Promise.allSettled(items.map(item => myTurn().then(() => work(item))));
  const results = settled.map(s => (s.status === "fulfilled" ? s.value : realError(s.reason)));
  const stopped = results.find(isStopped);
  if (stopped) throw stopped;
  return results;
}

/** 和 together 一样，但一件都不能少 */
export async function allOf<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results = await together(items, work);
  const error = worst(results.filter(r => r instanceof Error));
  if (error) throw error;
  return results as R[];
}

/** 两件不一样的事一起做，也是等都有了结果再往下 */
export async function both<A, B>(a: Promise<A>, b: Promise<B>): Promise<[A, B]> {
  const [x, y] = await Promise.allSettled([a, b]);
  const errors = [x, y].flatMap(s => (s.status === "rejected" ? [realError(s.reason)] : []));
  if (x.status === "rejected" || y.status === "rejected") throw worst(errors);
  return [x.value, y.value];
}

/**
 * 问的内容一样，key 就一样，存过的能接着用。提示词和格式改了，key 也跟着变。
 * "假装主模型出错"打开时另存一份：不然全是存过的，一个请求都不发，看不到备用模型起作用。
 */
function keyFor(desk: Desk, q: Ask<unknown>, content: unknown): string {
  const mode = desk.caller.pretendPrimaryDown ? "假装主模型出错" : "平时";
  return `${q.title}:${fingerprint(PROMPT_VERSION, mode, q.system, formatNote(q.schema), content)}`;
}

/** 直接问，要它按格式回答 */
export async function askJson<T>(desk: Desk, q: Ask<T>, user: string): Promise<T> {
  stopIfAsked(desk.caller.signal);
  return desk.once(keyFor(desk, q, user), () => desk.gate.json({ use: q.use, system: q.system, user, schema: q.schema, longest: q.longest }, desk.caller));
}

const MOST_TOOL_CALLS = 10;

/** 之前的对话，只有回答提问时才有 */
type Talk = { fromOwner: boolean; text: string }[];

/**
 * 让模型自己决定查什么，查够了再按格式回答。
 * 查满 10 次，或者查完了没按格式写，都不白查：把查到的给它，不带工具再写一次。这次还不行才返回 null，由各处自己决定怎么交给使用者。
 */
export async function askWithTools<T>(desk: Desk, q: Ask<T>, user: string, box: Toolbox, history: Talk = []): Promise<T | null> {
  if (!box.tools.length) return writeNow(desk, q, `${retell(history)}${user}`);
  const { primary, backup } = desk.gate.chat(q.use, desk.caller, q.longest);
  const agent = createAgent({
    model: primary,
    tools: box.tools,
    systemPrompt: `${q.system}\n\n${formatNote(q.schema)}`,
    middleware: [
      useSaved(desk, q),
      modelFallbackMiddleware(backup),
      toolCallLimitMiddleware({ runLimit: MOST_TOOL_CALLS, exitBehavior: "error" }),
    ],
  });
  const before = history.map(h => (h.fromOwner ? new HumanMessage(h.text) : new AIMessage(h.text)));
  let why: string;
  try {
    const out = await agent.invoke({ messages: [...before, new HumanMessage(user)] }, { recursionLimit: 100 });
    const written = out.messages.at(-1)?.text ?? "";
    const read = readJson(written, q.schema);
    if (read.ok) return read.value;
    why = `# 你刚才写的，格式不对\n${written}\n\n请用上面已有的内容，按格式重新写。`;
  } catch (e) {
    const error = realError(e);
    if (!isUsedUp(error)) throw error;
    why = "# 不能再查了\n已经查满了次数。请用上面已有的内容，现在就按格式写完。没查到的就当没有，不要编。";
  }
  return writeNow(desk, q, `${retell(history)}${user}${foundSoFar(box)}\n\n${why}`);
}

async function writeNow<T>(desk: Desk, q: Ask<T>, user: string): Promise<T | null> {
  try {
    return await askJson(desk, q, user);
  } catch (e) {
    if (isBadAnswer(realError(e))) return null;
    throw e;
  }
}

export const retell = (history: Talk) => (history.length ? `# 之前聊的\n${history.map(h => `${h.fromOwner ? OWNER : "助手"}：${h.text}`).join("\n")}\n\n` : "");

export function foundSoFar(box: Toolbox): string {
  const looked = box.found.slice(box.given);
  return looked.length ? `\n\n# 已经查到的\n${looked.join("\n\n")}` : "";
}

/** 每一次模型回答都存下来。停了再接着跑，查过的不用重查 */
const useSaved = (desk: Desk, q: Ask<unknown>) => createMiddleware({
  name: "UseSaved",
  wrapModelCall: async (request, handler) => {
    stopIfAsked(desk.caller.signal);
    // 工具调用的编号每次都随机，不能算进去
    const talk = request.messages.map(m => [m.type, m.text, AIMessage.isInstance(m) ? (m.tool_calls ?? []).map(c => [c.name, c.args]) : []]);
    const saved = await desk.once(keyFor(desk, q, talk), async () => {
      const reply = (await handler(request)) as AIMessage;
      return { text: reply.text, calls: (reply.tool_calls ?? []).map(c => ({ id: c.id ?? c.name, name: c.name, args: c.args })) };
    });
    return new AIMessage({ content: saved.text, tool_calls: saved.calls.map(c => ({ ...c, type: "tool_call" as const })) });
  },
});
