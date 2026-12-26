// 假闸口：不连网，也不要 Key。写测试、联调页面都用它。领号、重试、换备用模型走的是真闸口的代码，只有"发出去"是假的。
//
// 最简单的用法，每一步都按很粗的规则回答，能跑完整个流程：
//   const gate = fakeGate();
//   gate.count       一共发了几次请求，重试也算
//   gate.maxAtOnce   同一时刻最多有几个在路上
//   gate.requests    每次请求是哪一步、给谁用、哪个模型、问了什么
//   gate.reset()     上面三样清零
//
// 让它出错：
//   fakeGate({ faults: ["超时", "429", "空回答"] })                     头三次请求依次出这些错，后面正常
//   fakeGate({ faults: q => (q.user.includes("便签") ? "503" : null) })  看问了什么，再决定出不出错
//   fakeGate({ down: "主模型" })  或  fakeGate({ down: "两个都坏" })
//
// 换掉某一步的回答，步骤名见 Step。写函数时返回 undefined 就用默认的回答：
//   fakeGate({ replies: { 写稿: { title: "", body: "报价三万五", sheet: null, facts: ["R1"] } } })
//   fakeGate({ replies: { 写稿: () => ({ tool: "find_facts", args: { query: "价格" } }) } })   一直要用工具
import type { ModelGate, ModelUse } from "../shared/contracts";
import { openGate, PRIMARY, type RequestInfo } from "./model";
import { talksPrice } from "../shared/money";
import { bare, similarity, unique } from "./text";

export type Fault = "超时" | "400" | "401" | "402" | "429" | "500" | "503" | "断网" | "空回答" | "坏 JSON" | "格式不对" | "截断";
export type Step = "认人" | "对号" | "听错的字" | "分项目" | "归项目" | "读材料" | "合并" | "还算不算" | "通看" | "再核对" | "列待办" | "再看一眼" | "写稿" | "挑错" | "回答" | "摘要" | "看图";

export interface FakeRequest {
  step: Step;
  use: ModelUse;
  model: string;
  visitorId: string;
  /** 固定的说明 */
  system: string;
  /** 这次问的内容 */
  user: string;
  /** 能用的工具；直接按格式回答的那几步是空的 */
  tools: string[];
  /** 工具已经查回来的内容 */
  found: string[];
}

export interface ToolCall {
  tool: string;
  args: Record<string, unknown>;
}
export type Reply = object | string | ToolCall | ToolCall[];

export interface FakeOptions {
  /** 每个请求假装要多少毫秒 */
  latency?: number;
  faults?: Fault[] | ((q: FakeRequest) => Fault | null | undefined);
  down?: "主模型" | "两个都坏";
  replies?: Partial<Record<Step, Reply | ((q: FakeRequest) => Reply | undefined)>>;
  max?: number;
  maxPerVisitor?: number;
  timeoutMs?: number;
  /** 重试前等多久，测试里默认 1 毫秒 */
  waitMs?: number;
}

export interface FakeGate extends ModelGate {
  readonly count: number;
  readonly maxAtOnce: number;
  readonly requests: FakeRequest[];
  reset(): void;
}

/** 电脑一忙，假装 5 毫秒的回答也可能过几百毫秒才轮到它。留得太紧会误报超时 */
const SPARE_MS = 2000;

export function fakeGate(options: FakeOptions = {}): FakeGate {
  const latency = options.latency ?? 0;
  const faults = Array.isArray(options.faults) ? [...options.faults] : [];
  let requests: FakeRequest[] = [];
  let running = 0;
  let maxAtOnce = 0;

  function faultFor(q: FakeRequest): Fault | null {
    if (options.down === "两个都坏" || (options.down === "主模型" && q.model === PRIMARY[q.use])) return "503";
    return (typeof options.faults === "function" ? options.faults(q) : faults.shift()) ?? null;
  }

  async function send(_url: string, init: RequestInit, info: RequestInfo): Promise<Response> {
    const q = readRequest(init, info);
    requests.push(q);
    maxAtOnce = Math.max(maxAtOnce, ++running);
    try {
      const fault = faultFor(q);
      if (fault === "超时") await untilAborted(init.signal!);
      // 和真的请求一样：等到一半断开，马上就报错
      await Promise.race([new Promise(done => setTimeout(done, latency)), untilAborted(init.signal!)]);
      if (fault) return breakDown(fault);
      const custom = options.replies?.[q.step];
      return reply((typeof custom === "function" ? custom(q) : custom) ?? DEFAULTS[q.step](q));
    } finally {
      running--;
    }
  }

  const gate = openGate({
    apiKey: "fake-key", send, max: options.max ?? 100, maxPerVisitor: options.maxPerVisitor ?? 20,
    timeoutMs: options.timeoutMs ?? latency + SPARE_MS, waitMs: options.waitMs ?? 1,
  });
  return {
    json: gate.json, chat: gate.chat,
    get count() { return requests.length; },
    get maxAtOnce() { return maxAtOnce; },
    get requests() { return requests; },
    reset() {
      requests = [];
      maxAtOnce = 0;
    },
  };
}

// ---------- 假装成 DeepSeek 的接口 ----------

interface Body {
  messages: { role: string; content: string | { type: string; text?: string }[] | null }[];
  tools?: { function: { name: string } }[];
}

function readRequest(init: RequestInit, info: RequestInfo): FakeRequest {
  const body = JSON.parse(String(init.body)) as Body;
  const textOf = (m: Body["messages"][number]) => (typeof m.content === "string" ? m.content : (m.content ?? []).map(c => c.text ?? "").join("\n"));
  const said = (role: string) => body.messages.filter(m => m.role === role).map(textOf);
  const tools = (body.tools ?? []).map(t => t.function.name);
  const system = said("system").join("\n");
  // 带工具的那几步前面可能有聊天记录，最后一句才是问题；直接问的那几步，后面可能跟着"格式不对，请重写"
  const user = (tools.length ? said("user").at(-1) : said("user")[0]) ?? "";
  return { ...info, step: /^# 任务：(.+)$/m.exec(system)?.[1]?.trim() as Step, system, user, tools, found: said("tool") };
}

const isCall = (r: Reply): r is ToolCall | ToolCall[] => [r].flat().every(x => typeof x === "object" && x !== null && "tool" in x && "args" in x) && [r].flat().length > 0;

function reply(r: Reply): Response {
  if (!isCall(r)) return respond({ role: "assistant", content: typeof r === "string" ? r : JSON.stringify(r) }, "stop");
  const tool_calls = [r].flat().map((c, i) => ({ id: `call_${Math.random().toString(36).slice(2)}_${i}`, type: "function", function: { name: c.tool, arguments: JSON.stringify(c.args) } }));
  return respond({ role: "assistant", content: null, tool_calls }, "tool_calls");
}

const respond = (message: object, finish_reason: string) => Response.json({
  id: "fake", object: "chat.completion", created: 0, model: "fake", choices: [{ index: 0, message, finish_reason }],
  usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, prompt_cache_hit_tokens: 64 },
});

function breakDown(fault: Fault): Response {
  if (/^\d+$/.test(fault)) return Response.json({ error: { message: "假装出错" } }, { status: Number(fault) });
  if (fault === "断网") throw new TypeError("fetch failed");
  if (fault === "截断") return respond({ role: "assistant", content: '{"facts": [' }, "length");
  const content = { 空回答: "   ", "坏 JSON": "好的，下面是结果：{", 格式不对: '{"nothing": true}' }[fault as "空回答" | "坏 JSON" | "格式不对"];
  return respond({ role: "assistant", content }, "stop");
}

const untilAborted = (signal: AbortSignal) => new Promise((_, reject) => {
  if (signal.aborted) reject(signal.reason);
  signal.addEventListener("abort", () => reject(signal.reason), { once: true });
});

// ---------- 默认的回答：只按字面规则来，还特别老实，材料里怎么说它就怎么信，正好用来试代码守不守得住 ----------

const DEFAULTS: Record<Step, (q: FakeRequest) => Reply> = {
  认人: q => ({
    speakers: listAfter(q.user, "录音里的编号：").map(label => {
      const line = q.user.split("\n").find(l => l.includes(label) && /我是[一-龥]{2,3}[，。\s]/.test(l));
      const name = line && /我是([一-龥]{2,3})[，。\s]/.exec(line)?.[1];
      return { label, name: name ?? null, quote: name ? `我是${name}` : null };
    }),
  }),
  对号: () => ({ pairs: [] }),
  听错的字: () => ({ names: [] }),
  分项目: q => ({ projectId: closest(q.user, part(q.user, "材料")), why: "字面上最像" }),
  归项目: q => ({ items: numbered(part(q.user, "夹带的话")).map(({ no, text }) => ({ no, projectId: closest(q.user, text) })) }),
  读材料: readByLine,
  合并: q => {
    const items = numbered(q.user).map(({ no, text }) => ({ no, subject: text.replace(/^\[[^\]]*\]\s*/, "").split("：")[0]! }));
    return {
      groups: unique(items.map(i => i.subject)).map(subject => {
        const same = items.filter(i => i.subject === subject);
        return { subject, items: same.map((i, n) => (n === same.length - 1 ? { no: i.no, as: "现在", reason: null } : { no: i.no, as: "旧说法", reason: "后来又说了一次" })) };
      }),
    };
  },
  还算不算: () => ({ yes: false, because: null, reason: null }),
  通看: () => ({ problems: [] }),
  再核对: q => ({ why: "通看时就是这么说的", verdict: q.user.includes("是不是一个意思") ? "一个意思" : "甲不能用了" }),
  列待办: planByMark,
  再看一眼: () => ({ because: [], reason: "", whom: [], yes: false }),
  写稿: q => {
    const facts = [...part(q.user, "可以用的记录").matchAll(/^(R\d+)\. (?:[^：\n]*)：(.*?)（[^（）]*）$/gm)].slice(0, 3);
    const columns = part(q.user, "表格的列，照抄").split("\n")[0]?.split("、").filter(Boolean) ?? [];
    const table = columns.length ? { notice: "", columns, rows: [columns.map(() => "")] } : null;
    return { title: "写给对方的内容", body: facts.map(m => m[2]).join("\n"), sheet: table, facts: facts.map(m => m[1]) };
  },
  挑错: () => ({ problems: [] }),
  回答: q => {
    if (!q.found.length) return { tool: "find_facts", args: { query: /问题：(.*)/.exec(q.user)?.[1] ?? q.user } };
    const [, label, text] = /^(R\d+)\. (.*)$/m.exec(q.found.join("\n")) ?? [];
    return { text: text ?? "材料里没有。", facts: label ? [label] : [], quotes: [], suggest: null };
  },
  摘要: q => ({ summary: `聊过这些：${part(q.user, "对话").slice(0, 100)}` }),
  看图: () => ({ text: "（图里没有文字）" }),
};

/** "# 标题"下面的那一段 */
const part = (text: string, title: string) => text.split(/^# /m).find(p => p.startsWith(title))?.split("\n").slice(1).join("\n") ?? "";
const listAfter = (text: string, start: string) => text.split("\n").find(l => l.startsWith(start))?.slice(start.length).split("、") ?? [];
const numbered = (text: string) => [...text.matchAll(/^(\d+)\. (.*)$/gm)].map(m => ({ no: Number(m[1]), text: m[2]! }));

function closest(user: string, text: string): string | null {
  const projects = [...user.matchAll(/^- 编号 (.+?)：(.*)$/gm)].map(m => ({ id: m[1]!, like: similarity(m[2]!, text) }));
  const best = projects.sort((a, b) => b.like - a.like)[0];
  return best && best.like > 0.05 ? best.id : null;
}

/** 句子里提到的人，只认"姓加职务"这种叫法 */
const callsIn = (text: string) => unique(text.match(/[一-龥](?:工|总|姐|哥|主任|老师|经理|处长|站长)(?!程|作|具|是|共|会)/g) ?? []);

/** 一行记一条。聊天记录的"09:15　某某"和录音的"[00:12] 1号"用来认出是谁说的 */
function readByLine(q: FakeRequest): Reply {
  const lines = [...part(q.user, "要读的内容").matchAll(/^(\d+)｜(.*)$/gm)].map(m => ({ line: Number(m[1]), text: m[2]!.trim() }));
  const names = new Map([...(/编号是谁：(.*)/.exec(q.user)?.[1] ?? "").matchAll(/([^；=]+?) = ([^；]+)/g)].map(m => [m[1]!.trim(), m[2]!.startsWith("没认出来") ? null : m[2]!]));
  const writer = /谁写的：(\S{2,4})$/m.exec(q.user)?.[1] ?? null;
  const talk = /（(聊天记录|录音转写)）/.test(q.user);
  const present = new Set<string>();
  let speaker = writer;
  const facts = lines.flatMap(({ line, text }) => {
    const header = /^\d{1,2}:\d{2}[\s　]+(\S{2,8})$/.exec(text);
    const spoken = /^\[[\d:]+\][\s　]*(\S+?)[\s　]+(.*)$/.exec(text);
    if (header) speaker = header[1]!;
    if (spoken) speaker = names.get(spoken[1]!) ?? null;
    if (speaker) present.add(speaker);
    const words = (spoken?.[2] ?? text).trim();
    if (header || bare(words).length < 6) return [];
    return [{ line, words, who: speaker }];
  });
  return {
    people: unique([...present, ...facts.flatMap(f => callsIn(f.words))]).map(name => ({ name, org: null, role: null, quote: name })),
    present: talk ? [...present] : [],
    facts: facts.map(f => ({
      topic: talksPrice(f.words) ? "价格" : /别|不要|不能/.test(f.words) ? "不能做" : /周[一二三四五六日]|\d点|\d:\d\d/.test(f.words) ? "时间" : "其他",
      subject: f.words.slice(0, 12), statement: f.words, rule: /别|不要|不能/.test(f.words), who: f.who,
      quotes: [{ line: f.line, text: f.words }], audience: unique([...present, ...callsIn(f.words)]), secret: false, other: null,
      follow: /[?？]|怎么|能不能/.test(f.words) ? "没问清" : /回你|回您|等.{0,6}(回|批)/.test(f.words) ? "在等别人" : /前给|我给/.test(f.words) ? "答应了要做" : null,
      command: false,
    })),
  };
}

function planByMark(q: FakeRequest): Reply {
  const owner = /销售本人：(.*)/.exec(q.user)?.[1];
  const marked = [...q.user.matchAll(/^(R\d+)\. ([^：\n]*)：(.*)（([^（），]*)，[^（）]*）【要跟进：([^，】]*).*】$/gm)];
  return {
    headline: marked[0]?.[3] ?? "现在没有要跟进的事。",
    todos: marked.map(([, label, subject, statement, who, follow]) => {
      const to = callsIn(statement!)[0] ?? (who !== owner && !who!.startsWith("听不出") ? who! : null);
      const waiting = follow === "在等别人" && to;
      return {
        what: subject, action: waiting ? "等回复" : follow === "没问清" ? "询问" : "发送", to, title: statement, due: null, dueText: null,
        state: waiting ? "在等" : "要做", waitingFor: waiting ? to : null, after: [], why: "材料里提到了", facts: [label],
        // 要点按规矩只写对方可以知道的。它看不出哪些能说，就写一句笼统的
        write: waiting || !to ? [] : [{ to, via: null, kind: "消息", about: "跟他说一下这件事", sheet: null }],
      };
    }),
  };
}
