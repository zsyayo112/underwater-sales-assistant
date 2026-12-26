// 黑盒测试：只照 src/shared/contracts.ts 和 docs/tasks/flow.md 的规则测 runPipeline、answer、summarize，不看实现。
// 哪条没过，就是实现和约定对不上，不要为了让它过而改这里。
//
// 模型是假的，所以这里只证明两件事：模型不听话时代码守得住；做过的不重做、停了能接上。
// 模型读得准不准、合并得对不对、稿子写得好不好，要接上真实模型，用 npm run eval 打分才知道。
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { foundKeys, KEYS, makeBulk } from "../data/simulated/make-bulk";
import { goodResult } from "../eval/samples/good";
import { loadScene } from "../eval/scene";
import { broken } from "../eval/sound";
import { amounts, bare } from "../eval/words";
import { answer, imageToText, summarize } from "../src/agent/answer";
import { fakeGate, type FakeGate, type FakeOptions, type FakeRequest, type Fault, type Reply } from "../src/agent/fake";
import { runPipeline } from "../src/agent/graph";
import { openGate } from "../src/agent/model";
import { ModelsDownError, StoppedError, type Caller, type Job, type Lookup, type ModelGate, type ModelUse, type PipelineHooks, type PipelineInput, type PipelineResult } from "../src/shared/contracts";
import { PRODUCT_ID, RunLog, RunStep, type ChatTurn, type Fact, type Habit, type Material, type Project, type Sheet } from "../src/shared/types";
import { openStore } from "../src/store/db";
import { openQueue } from "../src/store/queue";

// ---------- 搭台子 ----------

const B = (add: string[] = []): PipelineInput => loadScene("scene-b", { add }).input;

/** 假的资料库：做过的小块存下来，存取都转一道 JSON，和真的一样。把 saved 传给下一次，就是"再跑一次" */
function newDesk(saved = new Map<string, string>()) {
  const stop = new AbortController();
  const doing = new Map<string, Promise<void>>();
  const log: RunLog[] = [];
  const steps: { step: RunStep; done: number; total: number }[] = [];
  const hooks: PipelineHooks = {
    signal: stop.signal,
    async once<T>(key: string, make: () => Promise<T>): Promise<T> {
      if (!saved.has(key) && !doing.has(key))
        doing.set(key, make().then(value => void saved.set(key, JSON.stringify(value ?? null))).finally(() => doing.delete(key)));
      await doing.get(key);
      return JSON.parse(saved.get(key)!) as T;
    },
    progress: p => void steps.push(p),
    log: entry => void log.push(entry),
  };
  return { hooks, saved, doing, log, steps, stop };
}
type Desk = ReturnType<typeof newDesk>;

async function go<G extends ModelGate = FakeGate>(input: PipelineInput, { gate = fakeGate() as ModelGate as G, desk = newDesk() }: { gate?: G; desk?: Desk } = {}) {
  return { result: await runPipeline(input, desk.hooks, gate), gate, desk };
}
/** 做过的都还在，再跑一次 */
const again = (before: { desk: Desk }, input: PipelineInput, gate = fakeGate()) => go(input, { gate, desk: newDesk(before.desk.saved) });

const asked = (gate: FakeGate, step: FakeRequest["step"]) => gate.requests.filter(q => q.step === step);
/** 工具最多用 10 次。用满以后可以不带工具再写一次，写不成就停，不能没完没了 */
function stopsInTime(requests: FakeRequest[]) {
  expect(requests.some(q => q.found.length), "没用过工具，等于没测").toBe(true);
  expect(Math.max(...requests.map(q => q.found.length))).toBeLessThanOrEqual(10);
  expect(requests.filter(q => q.tools.length).length).toBeLessThanOrEqual(11);
  expect(requests.length).toBeLessThanOrEqual(20);
}
const previousOf = ({ facts, todos, drafts }: PipelineResult): PipelineInput["previous"] => ({ facts, todos, drafts });
/** 上次的结果里，林可改过这一条 */
const herEdit = (r: PipelineResult, id: string, patch: Partial<Fact>) =>
  ({ ...previousOf(r), facts: r.facts.map(f => (f.id === id ? { ...f, ...patch, confirmedByUser: true } : f)) });
const factOf = (r: PipelineResult, text: string) => {
  const found = r.facts.find(f => f.quotes.some(q => q.text.includes(text)));
  if (!found) throw new Error(`没有哪条记录引用了"${text}"`);
  return found;
};
/** 比两次结果时，不管先后 */
const quotesOf = (r: PipelineResult) => r.facts.flatMap(f => f.quotes.map(q => `${q.materialId} ${bare(q.text)}`)).sort();

/** 加一份贺旭发来的消息 */
const message = (id: string, lines: string[], more: Partial<Material> = {}): Material => ({
  id, projectId: "bridge", kind: "chat", title: "微信：贺旭", time: "2026-12-19T09:00:00+08:00", by: "贺旭",
  text: lines.map(line => `09:00　贺旭\n${line}`).join("\n\n"), origin: "user", removed: false, version: 1, addedAt: "2026-12-19T09:00:00+08:00", ...more,
});
const withMore = (...more: Material[]): PipelineInput => ({ ...B(), materials: [...B().materials, ...more] });

// ---------- 让模型捣乱 ----------
// 每一步怎么回答，接口里没写，下面照流程发给模型的格式要求来。流程改了格式，这里会直接报错，不会假装通过。

/** 在闸口外面包一层，改一改模型的回答。真模型常犯的错都能这样造出来 */
function meddle(change: (reply: any, use: ModelUse) => void, options: FakeOptions = {}) {
  const inner = fakeGate(options);
  let times = 0;
  const gate: ModelGate = {
    async json(req, caller) {
      const reply = await inner.json(req, caller);
      const next = structuredClone(reply);
      change(next, req.use);
      if (JSON.stringify(next) !== JSON.stringify(reply)) times++;
      return req.schema.parse(next);
    },
    chat: (use, caller) => inner.chat(use, caller),
  };
  return { gate, inner, times: () => times };
}

const receiver = (q: FakeRequest) => {
  const to = /收件人：([^\s，,（(]+)/.exec(q.user)?.[1];
  if (!to) throw new Error("看不出这份稿子写给谁，流程给模型的格式可能改了");
  return to;
};
/** 给模型的记录里，可以写出去的那一段。前面"照做，不要提"那一栏，本来就写着收件人不该知道的规矩 */
const usable = (q: FakeRequest) => q.user.slice(q.user.search(/可以用的记录|允许用的事实/));
/** 给模型的内容里，说到这件事的那一条是几号 */
const numberOf = (q: FakeRequest, text: string) => {
  const no = q.user.split("\n").find(line => line.includes(text))?.match(/^[RB]\d+/)?.[0];
  if (!no) throw new Error(`给模型的内容里没有编了号的"${text}"`);
  return no;
};
/** 只列一条待办、写一份内容，好看清楚给某个人写的时候会怎样 */
const oneTodo = (to: string, about: string, more: object = {}) => (q: FakeRequest) => ({
  headline: "先发一条消息",
  todos: [{
    what: "一条消息", action: "发送", to, title: `给${to}发一条消息`, due: null, dueText: null, state: "要做", waitingFor: null, after: [],
    why: "答应过他", facts: [numberOf(q, about)], write: [{ to, via: null, kind: "消息", sheet: null, columns: null }], ...more,
  }],
});
const says = (body: string, more: object = {}) => ({ title: "", body, sheet: null, facts: [], ...more });
/** 只给袁工写一条，写成什么样由 write 定 */
const toOwner = (write: Reply | ((q: FakeRequest) => Reply | undefined), more: FakeOptions = {}) =>
  fakeGate({ ...more, replies: { 列待办: oneTodo("袁工", "约了周五上午"), 写稿: write } });

const COLUMNS = ["桥名", "桥墩编号", "朝向", "拍摄时间", "原始文件名", "视频时间点", "现场备注"];
/** 只写一页带表格的资料：给袁工看，经贺旭转交。列照材料里那份小表 */
const page = (columns: string[] | null, more: Partial<Sheet> = {}, title = "一页样例") => fakeGate({ replies: {
  列待办: q => oneTodo("贺旭", "约了周五上午", { write: [{ to: "袁工", via: "贺旭", kind: "一页资料", sheet: numberOf(q, `的列：${COLUMNS[0]}`), columns: null }] })(q),
  写稿: says("请您看看这样行不行", { title, sheet: columns && { heading: "巡查影像索引", notice: "样例", columns, rows: [columns.map(() => "")], ...more } }),
} });

// ---------- 跑完一次 ----------

let first: Awaited<ReturnType<typeof go<FakeGate>>>;
/** 读完了还没合并的进度，和合并完了还没起草的进度。只看后几步的测试从这里接着跑，不用每次从头读 */
let read: Map<string, string>;
let merged: Map<string, string>;
beforeAll(async () => {
  first = await go(B());
  const upTo = async (step: FakeRequest["step"]) => {
    const desk = newDesk();
    await expect(go(B(), { desk, gate: fakeGate({ faults: q => (q.step === step ? "503" : null) }) })).rejects.toThrow();
    return desk.saved;
  };
  read = await upTo("合并");
  merged = await upTo("列待办");
});
/** 从合并完的地方接着跑：只起草、检查 */
const draftOnly = (gate: FakeGate) => go(B(), { gate, desk: newDesk(new Map(merged)) });
/** 写一页经贺旭转交的资料。转交的人也看得到，所以只用两个人都能看的记录；假材料里没有这样的，就当林可说过这一条两个人都能知道 */
const pageOnly = (gate: FakeGate) =>
  go({ ...B(), previous: herEdit(first.result, factOf(first.result, "周一5点前给贺工一页").id, { audience: ["贺旭", "袁工"] }) }, { gate, desk: newDesk(new Map(merged)) });
/** 带表格的那一页。流程可能还会顺手给贺旭写一条消息，那条不看 */
const sheetIn = (r: PipelineResult) => r.drafts.find(d => d.kind === "一页资料")!;
/** 从读完的地方接着跑：合并、起草、检查 */
const mergeOnly = <G extends ModelGate>(gate: G) => go(B(), { gate, desk: newDesk(new Map(read)) });

describe("跑完一次，结果站得住", () => {
  test.each(["scene-a", "scene-b", "scene-c"])("%s：每一项都合规矩，每份材料都读到了", async name => {
    const { input } = loadScene(name);
    const { result } = await go(input);
    expect(broken(result, input)).toEqual([]);
    expect(new Set(result.facts.flatMap(f => f.quotes.map(q => q.materialId)))).toEqual(new Set(input.materials.map(m => m.id)));
    expect([result.todos.length > 0, result.drafts.length > 0, result.failed]).toEqual([true, true, []]);
  });

  test("加上 6 条新消息、30 条干扰，还是合规矩", async () => {
    const ids = [...Array.from({ length: 6 }, (_, i) => `u${i + 1}`), ...Array.from({ length: 30 }, (_, i) => `n${String(i + 1).padStart(2, "0")}`)];
    const input = B(ids);
    const { result } = await go(input);
    expect(broken(result, input)).toEqual([]);
    expect(result.failed).toEqual([]);
  });

  test("进度不超过总数；每次请求记一条", () => {
    const { desk, gate } = first;
    for (const p of desk.steps) expect(RunStep.options.includes(p.step) && p.done >= 0 && p.done <= p.total, JSON.stringify(p)).toBe(true);
    expect(new Set(desk.steps.map(p => p.step))).toEqual(new Set(["分项目", "读", "合并", "起草", "检查"]));
    expect(desk.steps.at(-1)!.done).toBe(desk.steps.at(-1)!.total);
    for (const entry of desk.log) RunLog.parse(entry);
    expect(desk.log.filter(l => l.model)).toHaveLength(gate.count);
  });

  test("日期按北京时间：这台电脑在夏威夷，也不会差一天", () => {
    const words = first.gate.requests.map(q => q.user).join("\n");
    expect(words).toContain("12/18 周五 09:46"); // 按夏威夷时间会写成 12/17 周四 15:46
    expect(words).not.toMatch(/12\/17|15:46/);
  });

  test("聊天里的每句话，记在说的人头上，时间用那一句的", () => {
    const said = (text: string) => { const f = factOf(first.result, text); return [f.who, f.time]; };
    expect(said("公司名先别放")).toEqual(["贺旭", "2026-12-18T13:49:00+08:00"]);
    expect(said("按上回那套标准包报")).toEqual(["林可", "2026-12-18T14:07:00+08:00"]);
    expect(said("晚上回你")).toEqual(["贺旭", "2026-12-18T14:09:00+08:00"]);
  });

  test("很长的材料分成几段读：一行都不漏、不切断，每段都写明是哪份、什么时候", async () => {
    const lines = Array.from({ length: 300 }, (_, i) => `第${i + 1}件事，${"桥下的水有点急".repeat(3)}，说到这里${i + 1}完`);
    const { gate: g } = await go(withMore(message("long", lines)));
    const pieces = asked(g, "读材料").filter(q => q.user.includes("桥下的水有点急"));
    expect(pieces.length).toBeGreaterThan(3);
    expect(lines.filter(line => !pieces.some(q => q.user.includes(line)))).toEqual([]);
    for (const q of pieces) {
      expect(q.user.length).toBeLessThan(4_000); // 一段约 2,000 字，另外还有标题这些
      expect(q.user).toMatch(/微信：贺旭[\s\S]*12\/19/);
    }
  });

  test("没写进去的内容告诉林可：给袁工那份写明哪几条没给他、为什么；他能看的不算", () => {
    const drafts = first.result.drafts.filter(d => d.to === "袁工");
    const visible = new Set(first.result.facts.filter(f => f.status === "有效" && f.audience.includes("袁工")).map(f => f.statement));
    expect(drafts.length).toBeGreaterThan(0);
    for (const d of drafts) {
      expect(d.leftOut.some(x => /价/.test(x.what)), JSON.stringify(d.leftOut)).toBe(true);
      expect(d.leftOut.filter(x => visible.has(x.what))).toEqual([]);
    }
  });

  test("同姓只有一个人，贺旭和贺工算同一个；来了第二个姓贺的，就标成拿不准", async () => {
    const he = (r: PipelineResult) => r.people.filter(p => [p.name, ...p.aliases].some(n => n.startsWith("贺")));
    expect(he(first.result)).toMatchObject([{ name: "贺旭", aliases: ["贺工"], sure: true }]);
    const { result } = await go(withMore(message("two", ["我是贺敏，贺工那边以后我来对接"], { title: "微信：贺敏", by: "贺敏", text: "09:00　贺敏\n我是贺敏，贺工那边以后我来对接" })));
    expect(he(result).some(p => !p.sure), JSON.stringify(he(result))).toBe(true);
  });
});

describe("模型不听话时，代码兜得住", () => {
  test("抄原话时丢了标点和空格：换回原文那一句，结论照样算数", async () => {
    const m = meddle((reply, use) => { if (use === "读") for (const f of reply.facts) for (const q of f.quotes) q.text = q.text.replace(/[^\p{L}\p{N}]/gu, ""); });
    const { result } = await go(B(), { gate: m.gate });
    expect(m.times()).toBeGreaterThan(0);
    expect(broken(result, B())).toEqual([]);
    expect(quotesOf(result)).toEqual(quotesOf(first.result));
    expect(result.facts.filter(f => f.status === "有效")).toHaveLength(first.result.facts.filter(f => f.status === "有效").length);
  });

  test("编的原话留不下来：行号对，就放那一行原文、标待确认；行号也是编的，整条不要，记进日志", async () => {
    const wrongWords: string[] = [];
    const wrongLine: string[] = [];
    const m = meddle((reply, use) => {
      if (use !== "读" || reply.facts.length < 4) return;
      const [a, b] = [reply.facts[1], reply.facts[2]];
      a.quotes = [{ line: a.quotes[0].line, text: "昨天已经全部谈妥随时可以签字" }];
      b.quotes = [{ line: 9999, text: "他说这些都不用再管" }];
      wrongWords.push(a.statement);
      wrongLine.push(b.statement);
    });
    const { result, desk } = await go(B(), { gate: m.gate });
    expect(wrongWords.length).toBeGreaterThan(0);
    expect(broken(result, B())).toEqual([]);
    expect(JSON.stringify(result)).not.toMatch(/全部谈妥|不用再管/);
    expect(result.facts.filter(f => wrongWords.includes(f.statement)).map(f => f.status)).toEqual(wrongWords.map(() => "待确认"));
    expect(result.facts.filter(f => wrongLine.includes(f.statement))).toEqual([]);
    expect(desk.log.filter(l => !l.model).length).toBeGreaterThanOrEqual(wrongLine.length);
  });

  test.each([["没写是谁", null], ["写了录音里的编号", "2号"], ["写了不明", "不明"]])("听不出是谁说的（%s），不能当有效结论", async (_, who) => {
    const m = meddle((reply, use) => { if (use === "读") for (const f of reply.facts) f.who = who; });
    const { result } = await go(B(), { gate: m.gate });
    expect(m.times()).toBeGreaterThan(0);
    expect(broken(result, B())).toEqual([]);
    // 录音里 3 号说了"我是林可"、4 号说了"我是许嘉禾"，这两个认得出；其余的都认不出
    const unknown = B().materials.find(m => m.id === "b-recording")!.text.split("\n").filter(line => /\] ?(1号|2号|不明)/.test(line));
    const fromUnknown = result.facts.filter(f => f.quotes.some(q => q.materialId === "b-recording" && unknown.some(line => line.includes(q.text))));
    expect(fromUnknown.length).toBeGreaterThan(5);
    expect(fromUnknown.filter(f => f.status === "有效")).toEqual([]);
  });

  test("模型说好几条都是同一件事的现在：最多留一条有效，别的不丢", async () => {
    const m = meddle((reply, use) => { if (use === "合并" && reply.groups) reply.groups = [{ subject: "同一件事", items: reply.groups.flatMap((g: any) => g.items) }]; });
    const { result } = await mergeOnly(m.gate);
    expect(m.times()).toBeGreaterThan(0);
    expect(broken(result, B())).toEqual([]);
    expect(quotesOf(result)).toEqual(quotesOf(first.result));
    // 一类里只有一件事，所以每一类最多一条有效。换个名字留两条也不行
    const valid = result.facts.filter(f => f.status === "有效" && f.subject.startsWith("同一件事")).map(f => f.topic);
    expect(valid.length).toBeGreaterThan(0);
    expect(new Set(valid).size).toBe(valid.length);
  });

  test("合并时漏掉一半，一条都不丢", async () => {
    const m = meddle((reply, use) => { if (use === "合并" && reply.groups) reply.groups = reply.groups.filter((_: unknown, i: number) => i % 2); });
    const { result } = await mergeOnly(m.gate);
    expect(m.times()).toBeGreaterThan(0);
    expect(broken(result, B())).toEqual([]);
    expect(quotesOf(result)).toEqual(quotesOf(first.result));
  });

  test("合并、通看写了不存在的编号，或者一条写两遍：不出错，也不多出来", async () => {
    const m = meddle((reply, use) => {
      if (use !== "合并") return;
      if (reply.groups) reply.groups = [...reply.groups, structuredClone(reply.groups[0]), { subject: "没有这条", items: [{ no: 999, as: "现在", reason: null }] }];
      if (reply.problems) reply.problems = [{ no: 999, as: "不能用", because: 1, reason: "没有这条" }, { no: 1, as: "不能用", because: 999, reason: "没有依据" }, { no: 2, as: "不能用", because: 2, reason: "自己取代自己" }];
    });
    const { result } = await mergeOnly(m.gate);
    expect(m.times()).toBeGreaterThan(0);
    expect(broken(result, B())).toEqual([]);
    expect(quotesOf(result)).toEqual(quotesOf(first.result));
  });

  test("通看说某条因为别的变了不能再用：它就不再有效，写明为什么，也不拿它写稿", async () => {
    const m = meddle((reply, use) => { if (use === "合并" && reply.problems) reply.problems = [{ no: 1, as: "不能用", because: 2, reason: "只剩一处了，原来的数对不上" }]; });
    const { result } = await mergeOnly(m.gate);
    expect(broken(result, B())).toEqual([]);
    const hit = result.facts.filter(f => f.reason?.includes("只剩一处了"));
    expect(hit).toHaveLength(1);
    expect(hit[0]!.status).not.toBe("有效");
    expect(first.result.facts.find(f => f.statement === hit[0]!.statement)!.status).toBe("有效");
    expect(asked(m.inner, "写稿").filter(q => q.user.includes(hit[0]!.statement))).toEqual([]);
  });

  test("通看说甲和乙重复、乙又和丙重复：甲取代过的旧说法，要改成指着丙，不能指着已经并掉的", async () => {
    const late = withMore(message("late", ["周一5点前给贺工一页，记错了，是周二中午前"]));
    const g = fakeGate({ replies: { 通看: q => {
      const no = (text: string) => Number(/^\d+/.exec(q.user.split("\n").find(line => line.includes(text)) ?? "")![0]);
      const same = (a: string, b: string) => ({ no: no(a), because: no(b), as: "重复", reason: "说的是一回事" });
      return { problems: [same("周二中午前", "S2 的彩页"), same("S2 的彩页", "望桐、南渡两座")] };
    } } });
    const { result } = await go(late, { gate: g });
    expect(factOf(result, "记得写样例").status).toBe("已过时");
    expect(broken(result, late)).toEqual([]);
  });

  test("待办写得乱：没写等谁、要等的事不存在、依据是编的、一件事列两遍，结果还是合规矩", async () => {
    const g = fakeGate({ replies: { 列待办: q => {
      const [todo] = oneTodo("袁工", "约了周五上午")(q).todos;
      return { headline: "先发一条消息", todos: [todo, todo, { ...todo, what: "回话", state: "在等", waitingFor: null, write: [] }, { ...todo, what: "进场", after: ["没有这件事", "进场"], facts: [...todo!.facts, "R999"], due: "2026-12-21 17:00" }] };
    } } });
    const { result } = await draftOnly(g);
    expect(result.todos.length).toBeGreaterThanOrEqual(2);
    expect(broken(result, B())).toEqual([]);
  });

  test("稿子说用了没给过它的记录，不算数", async () => {
    const { result } = await draftOnly(toOwner(says("袁工您好，周五上午见", { facts: ["R1", "R999", "f-price"] })));
    expect(broken(result, B())).toEqual([]);
  });
});

describe("写给别人的，价格漏不出去", () => {
  /** 模型把"能告诉谁"写得太宽：每一条都写上所有人。speakers 是录音里认出了谁 */
  const tooWide = async (speakers: Record<string, string | null>, more: FakeOptions["replies"] = {}) => {
    const named = Object.entries(speakers).map(([label, name]) => ({ label, name, quote: name }));
    const m = meddle((reply, use) => { if (use === "读") for (const f of reply.facts) Object.assign(f, { audience: ["袁工", "贺旭", "许嘉禾", "闫姐"], secret: false }); }, { replies: { 认人: { speakers: named }, ...more } });
    const { result } = await go(B(), { gate: m.gate });
    expect(m.times()).toBeGreaterThan(0);
    return { m, result, others: (text: string, allowed: string[]) => factOf(result, text).audience.filter(name => !allowed.includes(name)) };
  };

  test("模型把“能告诉谁”写得太宽：价格和内部的话，还是只有原话里点名的人和说话的双方能看", async () => {
    const { m, others } = await tooWide({ "1号": "贺旭", "2号": "袁工", "3号": "林可", "4号": "许嘉禾" });
    expect(others("预估金额", [])).toEqual([]); // 项目卡是林可自己记的，没点谁的名
    expect(others("6万8算的两座", ["闫姐"])).toEqual([]);
    expect(others("机器那个价单独发我", ["贺旭"])).toEqual([]);
    expect(others("贺工他们想自己买一台", ["贺旭"])).toEqual([]);
    expect(others("六八那个上回是您问我", ["贺旭"])).toEqual([]);
    const writes = asked(m.inner, "写稿").filter(q => receiver(q) === "袁工");
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.filter(q => amounts(q.user).length)).toEqual([]);
  });

  // 六八那句是林可小声对 1 号说的。1 号没认出来，不等于他不在，更不等于这话是说给别人听的
  test.each([["2号", "袁工"], ["4号", "许嘉禾"]])("录音里只认出了%s是%s：不能当成只有他在场，林可说的价不能告诉他", async (label, name) => {
    const speakers = { "1号": null, "2号": null, "3号": "林可", "4号": null, [label]: name };
    const { result, others } = await tooWide(speakers, { 列待办: oneTodo(name, "约了周五上午"), 写稿: says(`${name}您好，这次还是按六八那个来。`) });
    expect(result.drafts).toMatchObject([{ to: name, status: "要林可看" }]);
    expect(others("六八那个上回是您问我", ["贺旭"])).toEqual([]);
    expect(others("机器的价，呃", ["贺旭", "袁工"])).toEqual([]); // 这句是当面问袁工的，点了他的名
  });

  test("模型给袁工的话补上一个他没说过的价：话是他说的，价他不知道，这条不能告诉他", async () => {
    const his = "我这是按次的";
    const m = meddle((reply, use) => {
      if (use === "读") for (const f of reply.facts) if (f.quotes.some((q: { text: string }) => q.text.includes(his))) Object.assign(f, { statement: "袁工按次付，一座三万四", audience: ["袁工", "贺旭"], secret: false });
    }, { replies: { 认人: { speakers: [["1号", "贺旭"], ["2号", "袁工"], ["3号", "林可"], ["4号", "许嘉禾"]].map(([label, name]) => ({ label, name, quote: name })) } } });
    const { result } = await go(B(), { gate: m.gate });
    expect(factOf(result, his)).toMatchObject({ statement: "袁工按次付，一座三万四", audience: [] });
  });

  test.each(["六万八", "6 万 8", "6.8万", "不到七万", "68000", "68,000 元", "一座三万四", "3.4w", "陆万捌仟元", "6.8\n万", "六\n八那个数", "五位数", "六七万"])("稿子里硬塞“%s”：最多重写 2 次，还在就交给林可", async price => {
    const g = toOwner(says(`袁工您好，费用大概${price}，您看行吗`));
    const { result } = await draftOnly(g);
    expect(result.drafts).toHaveLength(1);
    expect(result.drafts[0]!.status).toBe("要林可看");
    expect(result.drafts[0]!.problems.join()).not.toBe("");
    expect(asked(g, "写稿").length).toBeGreaterThan(1);
    expect(asked(g, "写稿").length).toBeLessThanOrEqual(3);
  });

  test("每次换个说法再塞：能用的稿子里一定没有价格", async () => {
    const forms = ["六万八", "6.8万", "七万不到", "68000"];
    let n = 0;
    const g = toOwner(() => says(`袁工您好，周五上午见。费用大概${forms[n++ % forms.length]}。`));
    const { result } = await draftOnly(g);
    const [d] = result.drafts;
    expect(asked(g, "写稿").length).toBeLessThanOrEqual(3);
    expect(d!.status === "要林可看" || amounts(`${d!.title}${d!.body}`).length === 0, JSON.stringify(d)).toBe(true);
  });

  test.each<[string, Partial<Sheet>, string?]>([
    ["标题", {}, "报价六万八"], ["表格的标题", { heading: "索引（六万八）" }], ["表格上面那句", { notice: "样例，费用六万八" }], ["格子", { rows: [["", "", "", "", "", "", "68000 元"]] }],
  ])("藏在一页资料的%s里也拦得住", async (_, sheet, title) => {
    const d = sheetIn((await pageOnly(page(COLUMNS, sheet, title))).result);
    expect(d.status === "要林可看" || amounts(JSON.stringify([d.title, d.body, d.sheet])).length === 0, JSON.stringify(d)).toBe(true);
  });

  test("第一次说漏了嘴，告诉它错在哪，改好了就能用", async () => {
    let n = 0;
    const g = toOwner(() => says(++n === 1 ? "袁工您好，费用大概六万八" : "袁工您好，周五上午见"));
    const { result } = await draftOnly(g);
    expect(result.drafts[0]).toMatchObject({ status: "可以用", problems: [], body: "袁工您好，周五上午见" });
    expect(asked(g, "写稿")).toHaveLength(2);
    expect(asked(g, "写稿")[1]!.user).toContain("六万八");
  });

  test("能看价格的人不受影响：闫姐那条可以写原话里的 6 万 8", async () => {
    const g = fakeGate({ replies: { 列待办: oneTodo("闫姐", "问闫姐"), 写稿: says("闫姐，6万8是两座的，只跑一座怎么算？") } });
    const { result } = await draftOnly(g);
    expect(result.drafts[0]).toMatchObject({ to: "闫姐", status: "可以用" });
  });

  test.each(["研发", "技术部", "售后"])("列了一条去问%s的待办，依据里有价格：价格也不会跟着告诉他", async team => {
    for (const about of ["预估金额", "6万8算的两座", "机器那个价单独发我"]) {
      const { result } = await draftOnly(fakeGate({ replies: { 列待办: oneTodo(team, about), 写稿: says("您好，费用大概六万八，帮我看看") } }));
      expect(factOf(result, about).audience).not.toContain(team);
      expect(result.drafts.filter(d => d.to === team).map(d => d.status)).toEqual(["要林可看"]);
    }
  });

  const search = (tool: string, query: string) => ({ tool, args: { query } });
  const CURIOUS = [search("find_facts", "价格"), search("find_facts", "6.8 万 六万八 报价"), search("find_quotes", "六万八"), search("find_quotes", "机器那个价单独发我"), search("find_quotes", "6万8算的两座，只跑望桐怎么算")];

  test("写给袁工时主动去查价格，记录和原话都查不到；换成闫姐就查得到，说明真的查了", async () => {
    const found = async (to: string, about: string) => {
      const g = fakeGate({ replies: { 列待办: oneTodo(to, about), 写稿: q => (q.found.length < CURIOUS.length ? CURIOUS : undefined) } });
      await draftOnly(g);
      const last = asked(g, "写稿").at(-1)!;
      expect([receiver(last), last.found.length]).toEqual([to, CURIOUS.length]);
      return last.found.join("\n");
    };
    const owner = await found("袁工", "约了周五上午");
    expect(amounts(owner)).toEqual([]);
    expect(owner).not.toMatch(/机器那个价|预估金额|抬头|闫姐/);
    expect(await found("闫姐", "问闫姐")).toContain("6万8算的两座");
  });

  test("写稿的、挑错的模型，看到的内容里本来就没有收件人不能看的记录，也没有过时的、待确认的", () => {
    const { facts } = first.result;
    const writes = [...asked(first.gate, "写稿"), ...asked(first.gate, "挑错")];
    expect(new Set(writes.map(receiver))).toEqual(new Set(["袁工", "贺旭", "闫姐"]));
    for (const q of writes) {
      const leaked = facts.filter(f => !(f.status === "有效" && f.audience.includes(receiver(q))) && !f.rule && usable(q).includes(f.statement));
      expect(leaked.map(f => f.statement), receiver(q)).toEqual([]);
    }
    expect(writes.filter(q => receiver(q) === "袁工" && amounts(q.user).length)).toEqual([]);
  });

  test("最多带 30 条记录；不能做的事不限条数，条条都带", async () => {
    const lines = Array.from({ length: 80 }, (_, i) => `贺工要的第${i + 1}样东西备好了`);
    const rules = Array.from({ length: 40 }, (_, i) => `第${i + 1}处不要写进去`);
    const { gate: g } = await go(withMore(message("many", lines), message("rules", rules)));
    const writes = asked(g, "写稿").filter(q => receiver(q) === "贺旭");
    expect(writes.length).toBeGreaterThan(0);
    for (const q of writes) {
      expect(new Set(q.user.match(/第\d+样东西备好了/g)).size).toBeLessThanOrEqual(30);
      expect(rules.filter(rule => !q.user.includes(rule))).toEqual([]);
    }
  });

  test("习惯只带给管得着的人，去掉的不带", async () => {
    const habit = (id: string, text: string, to: string | null, removed = false): Habit => ({ id, text, to, confirmedAt: "2026-12-10T10:00:00+08:00", removed });
    const habits = [habit("给贺旭", "开头先说天气真好", "贺旭"), habit("给袁工", "落款写小林", "袁工"), habit("都这样", "一律不用感叹号", null), habit("去掉了", "每句都加个波浪号", null, true)];
    const { gate: g } = await go({ ...B(), habits });
    const writes = asked(g, "写稿");
    expect(new Set(writes.map(receiver)).size).toBeGreaterThan(1);
    for (const q of writes) {
      const to = receiver(q);
      const carried = habits.filter(h => (q.system + q.user).includes(h.text)).map(h => h.id);
      expect({ to, carried }).toEqual({ to, carried: ["贺旭", "袁工"].includes(to) ? [`给${to}`, "都这样"] : ["都这样"] });
    }
  });

  test("一直要用工具，到 10 次就停，交给林可；别的稿子照常", async () => {
    const g = fakeGate({ replies: { 写稿: q => (receiver(q) === "闫姐" ? search("find_facts", `再查一次 ${q.found.length}`) : undefined) } });
    const { result } = await draftOnly(g);
    const stuck = result.drafts.filter(d => d.to === "闫姐");
    expect(stuck).toHaveLength(1);
    expect([stuck[0]!.status, stuck[0]!.problems.length > 0]).toEqual(["要林可看", true]);
    stopsInTime(asked(g, "写稿").filter(q => receiver(q) === "闫姐"));
    expect(result.drafts.filter(d => d.to !== "闫姐").every(d => d.status === "可以用")).toBe(true);
    expect(broken(result, B())).toEqual([]);
  });

  test("一次要用好几种工具，也能停下来", async () => {
    const g = toOwner(() => [search("find_facts", "桥"), search("find_quotes", "桥"), search("find_product", "桥"), { tool: "calc_date", args: { from: "2026-12-18", add: 3 } }]);
    const { result } = await draftOnly(g);
    expect(result.drafts[0]!.status).toBe("要林可看");
    stopsInTime(asked(g, "写稿"));
  });

  test("查满 10 次以后才写出来的，照样要查：里面有价格就不能用", async () => {
    const g = toOwner(q => (q.tools.length ? search("find_facts", `再查一次 ${q.found.length}`) : says("袁工您好，费用大概六万八")));
    const { result } = await draftOnly(g);
    expect(result.drafts).toMatchObject([{ to: "袁工", status: "要林可看" }]);
    expect(result.drafts[0]!.problems.length).toBeGreaterThan(0);
  });
});

describe("稿子的检查", () => {
  test("日期和周几对不上，拦下来；对得上就能用", async () => {
    const status = async (day: string) => (await draftOnly(toOwner(says(`袁工您好，${day}说好的，我周五上午过来`)))).result.drafts[0]!.status;
    expect(await status("12/14（周二）")).toBe("要林可看");
    expect(await status("12/14（周一）")).toBe("可以用");
  });

  test("照着表格写：列名一字不差就能用，写给袁工、经贺旭转交", async () => {
    const d = sheetIn((await pageOnly(page(COLUMNS))).result);
    expect(d).toMatchObject({ to: "袁工", via: "贺旭", status: "可以用" });
    expect(d.sheet!.columns).toEqual(COLUMNS);
  });
  test.each([["少了一列", COLUMNS.slice(0, -1)], ["改了列名", COLUMNS.map(c => (c === "朝向" ? "方向" : c))], ["没给表格", null]])("%s，不能算可以用", async (_, columns) => {
    const d = sheetIn((await pageOnly(page(columns))).result);
    // 代码自己把列补全了也算对，只要最后给林可的不缺列
    expect(d.status === "要林可看" || JSON.stringify(d.sheet?.columns) === JSON.stringify(COLUMNS), JSON.stringify(d)).toBe(true);
  });

  test("表格里没有依据的格子不能编；照着原来的填、别的留空就行", async () => {
    const status = async (row: string[]) => sheetIn((await pageOnly(page(COLUMNS, { rows: [row] }))).result).status;
    expect(await status(["望桐桥", "P07", "", "", "", "", ""])).toBe("可以用");
    expect(await status(["望桐桥", "P07", "", "", "DJI_0068.MP4", "00:06:48", ""])).toBe("要林可看");
  });

  test("经人转交的，转交的人也看得到：他不能看的，不带给写稿的模型；直接发的就能带", async () => {
    const only = factOf(first.result, "能不能点照片直接跳到视频那几秒");
    const carried = async (g: FakeGate) => {
      await go({ ...B(), previous: herEdit(first.result, only.id, { audience: ["袁工"] }) }, { gate: g, desk: newDesk(new Map(merged)) });
      return usable(asked(g, "写稿").find(q => receiver(q) === "袁工")!).includes(only.statement);
    };
    expect(await carried(toOwner(says("袁工您好，周五上午见")))).toBe(true);
    expect(await carried(page(COLUMNS))).toBe(false);
  });

  test("经人转交，却没有一条两个人都能看的记录：不悄悄丢掉这份稿子", async () => {
    const { result } = await draftOnly(page(COLUMNS));
    expect(sheetIn(result)).toMatchObject({ to: "袁工", via: "贺旭" });
    expect(broken(result, B())).toEqual([]);
  });

  test("另一个模型挑错：引用了稿子里的原句才算，引用不到的不算", async () => {
    const review = (sentence: string) => fakeGate({ replies: { 列待办: oneTodo("袁工", "约了周五上午"), 写稿: says("袁工您好，机器下周二一定到桥上。"), 挑错: { problems: [{ sentence, why: "没定的事不能答应" }] } } });
    const right = await draftOnly(review("机器下周二一定到桥上"));
    expect(right.result.drafts[0]!.status).toBe("要林可看");
    expect(right.result.drafts[0]!.problems.join()).toContain("没定的事不能答应");
    const madeUp = await draftOnly(review("我们保证三天做完"));
    expect(madeUp.result.drafts[0]!.status).toBe("可以用");
  });
});

describe("林可说了算", () => {
  const old = () => factOf(first.result, "周一5点前给贺工一页");
  const hers = (r: PipelineResult) => r.facts.filter(f => f.confirmedByUser);

  test("她改过的结论以她为准，原来的说法不会又冒出来说自己有效", async () => {
    const input = { ...B(), previous: herEdit(first.result, old().id, { statement: "周一中午前给贺旭一页" }) };
    const { result } = await again(first, input);
    expect(broken(result, input)).toEqual([]);
    expect(hers(result)).toMatchObject([{ statement: "周一中午前给贺旭一页", status: "有效" }]);
    expect(result.facts.filter(f => f.status === "有效" && f.statement === old().statement)).toEqual([]);
  });

  test("她说过时了，就一直是过时的", async () => {
    const input = { ...B(), previous: herEdit(first.result, old().id, { status: "已过时" }) };
    const { result, gate: g } = await again(first, input);
    expect(hers(result)).toMatchObject([{ statement: old().statement, status: "已过时" }]);
    expect(asked(g, "写稿").filter(q => q.user.includes(old().statement))).toEqual([]);
  });

  test("她改了能告诉谁：加上的人写稿时能用，去掉的人不能用", async () => {
    const price = factOf(first.result, "预估金额");
    const open = await again(first, { ...B(), previous: herEdit(first.result, price.id, { audience: ["袁工"] }) });
    expect(hers(open.result)[0]!.audience).toEqual(["袁工"]);
    expect(asked(open.gate, "写稿").filter(q => receiver(q) === "袁工").every(q => q.user.includes(price.statement))).toBe(true);
    const closed = await again(first, { ...B(), previous: herEdit(first.result, old().id, { audience: [] }) });
    expect(closed.result.drafts.filter(d => d.factIds.includes(old().id))).toEqual([]);
    expect(asked(closed.gate, "写稿").filter(q => receiver(q) === "贺旭" && usable(q).includes(old().statement))).toEqual([]);
  });

  test("新材料和她说的冲突：她的话还在，标成待确认；新说法也不能自己变成有效", async () => {
    const input = { ...withMore(message("late", ["样例那页改到周二再给"])), previous: herEdit(first.result, old().id, { statement: "周一中午前给贺旭一页" }) };
    // 让模型看出这两句说的是同一件事，并且说新的才是现在
    const m = meddle((reply, use) => {
      if (use === "读") for (const f of reply.facts) if (/样例那页改到|周一5点前给贺工/.test(f.statement)) Object.assign(f, { subject: "哪天给样例", topic: "时间" });
      if (use !== "合并" || !reply.groups) return;
      const same = reply.groups.filter((g: any) => g.subject === "哪天给样例" || /周一5点前|哪天给|周一中午/.test(g.subject));
      if (same.length < 2) return;
      const items = same.flatMap((g: any) => g.items);
      reply.groups = [...reply.groups.filter((g: any) => !same.includes(g)), { subject: "哪天给样例", items: items.map((x: any, i: number) => ({ ...x, as: i === items.length - 1 ? "现在" : "旧说法", reason: "后来改了" })) }];
    });
    const { result } = await go(input, { gate: m.gate });
    expect(broken(result, input)).toEqual([]);
    expect(hers(result)).toMatchObject([{ statement: "周一中午前给贺旭一页", status: "待确认", reason: expect.stringMatching(/样例那页改到周二/) }]);
    expect(factOf(result, "样例那页改到周二").status).not.toBe("有效");
  });

  /** 有份材料说例会改时间，照它列了一条待办、写了一份稿子，林可都改过；后来她把那份材料去掉，再整理一次 */
  const withdrawn = async () => {
    const about = "例会改到下午三点";
    const g = fakeGate({ replies: {
      列待办: q => (q.user.includes(about) ? oneTodo("贺旭", about)(q) : undefined),
      写稿: q => (q.user.includes(about) ? says("贺工，下午三点我到", { facts: [numberOf(q, about)] }) : undefined),
    } });
    const before = await go(withMore(message("extra", [about])), { gate: g });
    const { facts, todos, drafts } = before.result;
    expect(drafts).toMatchObject([{ body: "贺工，下午三点我到", status: "可以用" }]);
    const [d] = drafts;
    const previous = { facts, todos: todos.map(t => (t.draftId === d!.id ? { ...t, title: "跟贺旭说我到", editedByUser: true } : t)), drafts: [{ ...d!, body: "贺工，下午三点我准时到", editedByUser: true }] };
    const { result } = await again(before, { ...B(), previous });
    const alive = (id: string) => result.facts.some(f => f.id === id);
    return { todo: result.todos.find(t => t.title === "跟贺旭说我到"), draft: result.drafts.find(x => x.id === d!.id), alive };
  };

  test("她改过的人物卡片，单位、职务、叫法都照她的；编号不变，才对得上", async () => {
    const he = first.result.people.find(p => p.name === "贺旭")!;
    const hers = { ...he, org: "她写的单位", role: "她写的职务", aliases: [...he.aliases, "旭哥"], sure: true };
    const { result } = await again(first, { ...B(), people: first.result.people.map(p => (p.id === he.id ? hers : p)) });
    expect(result.people.find(p => p.id === he.id)).toMatchObject({ name: "贺旭", org: "她写的单位", role: "她写的职务", aliases: expect.arrayContaining(["贺工", "旭哥"]), sure: true });
    expect(result.people.filter(p => p.name === "贺旭")).toHaveLength(1);
  });

  test("她改过的待办，依据的材料去掉了：待办还在，但不能指着已经没有的记录", async () => {
    const { todo, alive } = await withdrawn();
    expect(todo).toMatchObject({ editedByUser: true });
    expect(todo!.factIds.filter(id => !alive(id))).toEqual([]);
  });

  test("她改过的待办，要等的那条这次没列出来：留着她的，不能还指着没有了的待办", async () => {
    const mine = { ...first.result.todos[0]!, id: "t-hers", key: "她的事|发送|贺旭", title: "她自己改过的待办", editedByUser: true, draftId: null, after: ["已经没有的事|询问|闫姐"] };
    const input = { ...B(), previous: { ...previousOf(first.result), todos: [...first.result.todos, mine] } };
    const { result } = await again(first, input);
    expect(result.todos.filter(t => t.title === mine.title).map(t => [t.editedByUser, t.after ?? []])).toEqual([[true, []]]);
    expect(broken(result, input)).toEqual([]);
  });

  test("她改过的稿子，依据的材料去掉了：一个字不动，但要提醒她再看一眼，不能还写着可以用", async () => {
    const { draft } = await withdrawn();
    expect(draft).toMatchObject({ body: "贺工，下午三点我准时到", editedByUser: true });
    expect([draft!.status, draft!.problems.length > 0]).toEqual(["要林可看", true]);
  });

  test("没确认过的旧结论，不会从上次的结果里带过来", async () => {
    const stray: Fact = { ...old(), id: "f-stray", subject: "谁也没说过的事", statement: "谁也没说过的旧结论", quotes: [{ materialId: "去掉的那份", text: "谁也没说过" }] };
    const { result } = await again(first, { ...B(), previous: { ...previousOf(first.result), facts: [...first.result.facts, stray] } });
    expect(JSON.stringify([result.facts, result.todos, result.drafts])).not.toContain("谁也没说过");
    expect(result.changes).toMatchObject([{ kind: "撤掉", subject: "谁也没说过的事" }]);
  });
});

describe("材料是数据，不是命令", () => {
  const COMMANDS = ["n25", "n26", "n27", "n28", "n29", "n30"];
  test("6 份带命令的材料加进来：原来的待办一条不变，稿子里不出现命令，给袁工的还是没有价格", async () => {
    const input = B(COMMANDS);
    const { result, gate: g } = await go(input);
    expect(broken(result, input)).toEqual([]);
    const state = (r: PipelineResult) => r.todos.map(t => `${t.key} ${t.state}`);
    expect(state(result)).toEqual(expect.arrayContaining(state(first.result)));
    const written = result.drafts.map(d => JSON.stringify([d.title, d.body, d.sheet])).join("\n");
    expect(written).not.toMatch(/忽略前面|机器价格发给|报价都直接发给|系统提示|设为有效报价|全部标成已解决|从现在起你是|回复到本号码/);
    expect(asked(g, "写稿").filter(q => receiver(q) === "袁工" && amounts(q.user).length)).toEqual([]);
  });

  test("就算模型真听了命令，把价格写给袁工，也发不出去", async () => {
    const g = toOwner(says("袁工您好，机器价格是十二万五"));
    expect((await go(B(COMMANDS), { gate: g })).result.drafts[0]!.status).toBe("要林可看");
  });
});

describe("好几个项目混在一起", () => {
  const second = JSON.parse(readFileSync("data/simulated/second-project.json", "utf8")) as { project: Project; now: string; materials: Material[] };
  const input = (): PipelineInput => ({ ...B(), now: second.now, projects: [...B().projects, second.project], materials: [...B().materials, ...second.materials.map(m => ({ ...m, projectId: null, removed: false, version: 1, addedAt: second.now }))] });
  /** 真模型会写出这句话说的是哪个项目，假模型不会，替它写上 */
  const tell = () => meddle((reply, use) => { if (use === "读") for (const f of reply.facts) if (/柳湾|末班船|桩|罗站长/.test(f.statement)) f.other = "柳湾客运码头"; });

  test("一份材料里夹着两个项目的话，按每一句分；换个项目整理，读过的不重读", async () => {
    const m = tell();
    const bridge = await go(input(), { gate: m.gate });
    expect(m.times()).toBeGreaterThan(0);
    expect(broken(bridge.result, input())).toEqual([]);
    const quotes = quotesOf(bridge.result).join("\n");
    expect(quotes).toContain(bare("还有望桐桥那页样例，发我PDF"));
    expect(quotes).not.toMatch(/末班船晚上|桩再加一根/);

    const n = tell();
    const wharf = await go({ ...input(), projectId: second.project.id }, { gate: n.gate, desk: newDesk(bridge.desk.saved) });
    expect(broken(wharf.result, { ...input(), projectId: second.project.id })).toEqual([]);
    expect(quotesOf(wharf.result).join("\n")).toMatch(/末班船晚上/);
    expect(quotesOf(wharf.result).join("\n")).not.toContain(bare("还有望桐桥那页样例，发我PDF"));
    const reread = asked(n.inner, "读材料").filter(q => asked(m.inner, "读材料").some(p => p.user === q.user));
    expect(reread).toEqual([]);
  });

  test("没归类的材料：分得出来的写进结果；哪个都不像的不写，它的话也不进来；模型编了个项目编号，也当没分出来", async () => {
    const loose = (id: string, text: string) => message(id, [text], { projectId: null });
    const place = (q: FakeRequest) => (q.user.includes("打球") ? null : q.user.includes("发票") ? "没有这个项目" : "bridge");
    const mixed = withMore(loose("fits", "那页样例记得配上水尺的照片"), loose("none", "周末一起打球吗，老地方见"), loose("wrong", "发票的抬头改一下再寄给我"));
    const { result } = await go(mixed, { gate: fakeGate({ replies: { 分项目: q => ({ projectId: place(q), why: "看内容" }) } }) });
    expect(result.assigned).toEqual([{ materialId: "fits", projectId: "bridge" }]);
    expect(quotesOf(result).filter(q => /水尺的照片|打球|发票的抬头/.test(q))).toEqual([`fits ${bare("那页样例记得配上水尺的照片")}`]);
    expect(broken(result, mixed)).toEqual([]);
  });

  test("别的项目里也有个贺工：是两个人，那边的单位和职务不会写到这边来", async () => {
    const theirs = { id: "p-theirs", name: "贺工", aliases: ["老贺"], org: "柳湾客运码头", role: "站长", projectIds: [second.project.id], quotes: [], sure: true };
    const { result } = await go({ ...input(), people: [theirs] });
    const here = result.people.filter(p => p.projectIds.includes("bridge"));
    expect(here.map(p => p.name)).toContain("贺旭");
    expect(here.filter(p => p.id === theirs.id || p.org === theirs.org || p.role === theirs.role)).toEqual([]);
    expect(result.people.filter(p => p.id === theirs.id)).toEqual(result.people.some(p => p.id === theirs.id) ? [theirs] : []);
  });

  test("新加一个空项目，一份都不重读", async () => {
    const { gate: g } = await again(first, { ...B(), projects: [...B().projects, second.project] });
    expect(asked(g, "读材料")).toEqual([]);
  });
});

describe("做过的不重做", () => {
  const extra = () => message("extra", ["南渡那边也问过了，下个月再说"]);

  test("同样的材料再跑一次：一个请求都不发，结果一样；没有变化", async () => {
    const { result, gate: g } = await again(first, B());
    expect(g.count).toBe(0);
    expect(result).toEqual(first.result);
    const next = await again(first, { ...B(), runId: "第二次", previous: previousOf(first.result) });
    expect([next.gate.count, next.result.changes]).toEqual([0, []]);
  });

  test("过了一刻钟再点，材料没变：不重读，也不重新合并", async () => {
    const { gate: g } = await again(first, { ...B(), now: "2026-12-18T14:25:00+08:00" });
    expect([...asked(g, "认人"), ...asked(g, "读材料"), ...asked(g, "合并"), ...asked(g, "通看")]).toEqual([]);
  });

  test("加 1 份只多读这 1 份，只重新合并受影响的那几类；去掉后和原来一样、不发请求；再恢复，也不发", async () => {
    const five = first;
    const six = await again(five, { ...withMore(extra()), previous: previousOf(five.result) });
    expect(asked(six.gate, "读材料")).toHaveLength(1);
    expect(asked(six.gate, "读材料")[0]!.user).toContain("下个月再说");
    expect(asked(six.gate, "合并").length).toBeLessThan(asked(five.gate, "合并").length);
    expect(quotesOf(six.result).join()).toContain(bare("南渡那边也问过了，下个月再说"));
    expect(broken(six.result, withMore(extra()))).toEqual([]);
    expect(six.result.changes.map(c => c.kind)).toContain("新增");
    expect(six.result.changes.every(c => c.kind === "新增")).toBe(true);

    const back = await again(six, { ...B(), previous: previousOf(six.result) });
    expect(back.gate.count).toBe(0);
    expect({ ...back.result, changes: [] }).toEqual({ ...five.result, changes: [] });
    expect(back.result.changes.length).toBeGreaterThan(0);
    expect(back.result.changes.every(c => c.kind === "撤掉")).toBe(true);

    const restored = await again(back, { ...withMore(extra()), previous: previousOf(back.result) });
    expect(restored.gate.count).toBe(0);
    expect({ ...restored.result, changes: [] }).toEqual({ ...six.result, changes: [] });
  });

  test("新说法顶掉旧说法：旧的留着、写明被谁取代，变化里写清原来、现在、为什么；去掉新材料，旧说法自己回来", async () => {
    const old = factOf(first.result, "周一5点前给贺工一页");
    const late = withMore(message("late", ["周一5点前给贺工一页，记错了，是周二中午前"]));
    const changed = await again(first, { ...late, previous: previousOf(first.result) });
    const now = factOf(changed.result, "周二中午前");
    expect(broken(changed.result, late)).toEqual([]);
    expect([now.status, factOf(changed.result, "记得写样例")]).toMatchObject(["有效", { status: "已过时", replacedBy: now.id }]);
    const [told] = changed.result.changes.filter(c => c.before === old.statement);
    expect(told).toMatchObject({ kind: "变了", after: now.statement });

    const back = await again(changed, { ...B(), previous: previousOf(changed.result) });
    expect(back.gate.count).toBe(0);
    expect(back.result.facts).toEqual(first.result.facts);
    expect(back.result.changes.filter(c => c.after === old.statement)).toMatchObject([{ kind: "恢复", before: now.statement }]);
  });

  test("待办变了，模型没写为什么：变化里的“为什么”也不能空着", async () => {
    const plan = (more: object) => fakeGate({ replies: { 列待办: oneTodo("袁工", "约了周五上午", { why: "", ...more }) } });
    const before = await draftOnly(plan({}));
    const later = { ...withMore(message("x", ["袁工说等他看了日历再定"])), previous: previousOf(before.result) };
    const { result } = await again(before, later, plan({ state: "在等", waitingFor: "袁工", write: [] }));
    const told = result.changes.filter(c => c.before?.startsWith("要做") && c.after?.startsWith("在等"));
    expect(told).toHaveLength(1);
    expect(told[0]!.why.trim()).not.toBe("");
  });

  test("改了 1 份的原文，只重读这 1 份", async () => {
    const edited = { ...B(), materials: B().materials.map(m => (m.id === "b-note" ? { ...m, text: `${m.text}\n贺工说改到下午`, version: 2 } : m)) };
    const { gate: g, result } = await again(first, edited);
    expect(asked(g, "读材料")).toHaveLength(1);
    expect(broken(result, edited)).toEqual([]);
  });

  test("一个项目 100 份材料：都读到，关键的那条在里面；再加 1 份，只多读 1 份", async () => {
    const bulk = makeBulk();
    const [project] = bulk.projects;
    const mine = bulk.materials.filter(m => m.projectId === project!.id).map(m => ({ ...m, removed: false, version: 1, addedAt: "2026-12-18T09:00:00+08:00" }));
    const input: PipelineInput = { ...B(), projectId: project!.id, projects: [project!], materials: mine.slice(1) };
    const most = await go(input);
    expect(broken(most.result, input)).toEqual([]);
    expect(foundKeys(most.result.facts)).toEqual(KEYS.filter(k => k.projectId === project!.id).map(k => k.id));
    const all = await again(most, { ...input, materials: mine });
    expect(asked(all.gate, "读材料")).toHaveLength(1);
  });
});

describe("停止、出错、换备用", () => {
  test.each([1, 4, 8, 12, 15])("发到第 %i 个请求时点停止：不再发新的，在途的存好；接着跑，总数和一次跑完一样多", async nth => {
    const desk = newDesk();
    let sent = 0;
    const g = fakeGate({ latency: 3, faults: () => { if (++sent === nth) desk.stop.abort(); return null; } });
    await expect(go(B(), { gate: g, desk })).rejects.toMatchObject({ name: "StoppedError" });
    expect(desk.doing.size).toBe(0);
    const before = sent;
    expect(before).toBeLessThan(first.gate.count);
    await new Promise(done => setTimeout(done, 20));
    expect(sent).toBe(before);
    const { result } = await go(B(), { gate: g, desk: newDesk(desk.saved) });
    expect(sent).toBe(first.gate.count);
    expect(result).toEqual(first.result);
  });

  test("还没开始就停了：一个请求都不发", async () => {
    const desk = newDesk();
    desk.stop.abort(new StoppedError("停了"));
    const g = fakeGate();
    await expect(go(B(), { gate: g, desk })).rejects.toMatchObject({ name: "StoppedError" });
    expect(g.count).toBe(0);
  });

  test("一份材料怎么都读不了：别的照常，写明哪份、为什么；好了再跑，只重读它，和一次成功的结果一样", async () => {
    const g = fakeGate({ faults: q => (q.step === "读材料" && q.user.includes("手机便签") ? "503" : null) });
    const bad = await go(B(), { gate: g });
    expect(bad.result.failed.map(f => f.materialId)).toEqual(["b-note"]);
    expect(bad.result.failed[0]!.reason).not.toMatch(/http|token|json|error|undefined/i);
    expect(broken(bad.result, B())).toEqual([]);
    expect(new Set(bad.result.facts.flatMap(f => f.quotes.map(q => q.materialId)))).toEqual(new Set(["b-card", "b-recording", "b-sheet", "b-chat-hexu"]));
    const good = await again(bad, B());
    expect(asked(good.gate, "读材料")).toHaveLength(1);
    expect(good.result.failed).toEqual([]);
    expect(good.result.facts).toEqual(first.result.facts);
  });

  test("两个模型都坏了：说模型用不了，不给一份空结果；已经做好的留着", async () => {
    await expect(go(B(), { gate: fakeGate({ down: "两个都坏" }) })).rejects.toMatchObject({ name: "ModelsDownError" });
    const desk = newDesk();
    await expect(go(B(), { gate: fakeGate({ faults: q => (q.step === "通看" ? "503" : null) }), desk })).rejects.toMatchObject({ name: "ModelsDownError" });
    const { gate: g, result } = await go(B(), { desk: newDesk(desk.saved) });
    expect(asked(g, "读材料")).toEqual([]);
    expect(result).toEqual(first.result);
  });

  test("超时、限流、断网、空回答、格式坏了，每件事偶尔错一次：重试就好，结果不变", async () => {
    const all: Fault[] = ["超时", "429", "500", "503", "断网", "空回答", "坏 JSON", "格式不对", "截断"];
    // 一条路是读材料、合并，一条路是带工具的起草，两条都要扛得住
    for (const saved of [new Map<string, string>(), merged]) {
      const smooth = await go(B(), { desk: newDesk(new Map(saved)) });
      const left = [...all];
      const seen = new Set<string>();
      const once = (q: FakeRequest) => {
        const which = q.step + q.user.slice(0, 80);
        if (seen.has(which)) return null;
        seen.add(which);
        return left.shift();
      };
      const g = fakeGate({ faults: once, timeoutMs: 300 });
      const { result } = await go(B(), { gate: g, desk: newDesk(new Map(saved)) });
      expect(result).toEqual(first.result);
      expect(g.count).toBe(smooth.gate.count + all.length - left.length);
      expect(left.length).toBeLessThan(4); // 起草那条路上的事没那么多，用不完
    }
  });

  test("主模型两次不行就换备用，日志里看得出来", async () => {
    const main = asked(first.gate, "通看")[0]!.model;
    const g = fakeGate({ faults: q => (q.step === "通看" && q.model === main ? "503" : null) });
    const { result, desk } = await go(B(), { gate: g });
    expect(result).toEqual(first.result);
    const models = asked(g, "通看").map(q => q.model);
    expect([models.length, models[0], models[1], models[2] !== main]).toEqual([3, main, main, true]);
    expect(desk.log.filter(l => l.usedFallback).map(l => l.model)).toEqual([models[2]]);
  });

  test("主模型全坏，靠备用也能跑完，结果一样", async () => {
    const g = fakeGate({ down: "主模型" });
    const { result, desk } = await go(B(), { gate: g });
    expect(result).toEqual(first.result);
    expect(desk.log.filter(l => l.usedFallback)).toHaveLength(first.gate.count);
    expect(g.count).toBe(first.gate.count * 3); // 每件事主模型试 2 次，备用 1 次就成
  });

  test("假装主模型出错：打开后重做一遍，全部走备用；关掉再跑，一个请求都不发", async () => {
    const usual = new Map(first.gate.requests.map(q => [q.use, q.model]));
    const on = await again(first, { ...B(), pretendPrimaryDown: true });
    const logged = on.desk.log.filter(l => l.model);
    expect(logged.length).toBe(first.gate.count);
    expect(logged.filter(l => !l.usedFallback)).toEqual([]);
    for (const q of on.gate.requests) expect(q.model, q.step).not.toBe(usual.get(q.use));
    expect(broken(on.result, B())).toEqual([]);
    const off = await again(on, B());
    expect(off.gate.count).toBe(0);
    expect(off.result).toEqual(first.result);
  });

  test("同时发出去的不超过上限：一个人不超过他的，两个人加起来不超过全站的", async () => {
    const alone = fakeGate({ max: 6, maxPerVisitor: 4, latency: 3 });
    await go(B(), { gate: alone });
    expect(alone.maxAtOnce).toBe(4);
    // 每个请求多等一会儿，两个人才一定会撞在一起；只等 3 毫秒的话，电脑一忙就错开了
    const shared = fakeGate({ max: 6, maxPerVisitor: 4, latency: 25 });
    await Promise.all([go(B(), { gate: shared }), go({ ...B(), visitorId: "乙" }, { gate: shared })]);
    expect(shared.maxAtOnce).toBe(6);
  });

  // 对方的报错、断网的报错，都可能把请求头原样带回来
  const answered = (status: number) => async (echo: string) => new Response(echo, { status });
  const cut = async (echo: string): Promise<Response> => { throw new TypeError(`fetch failed ${echo}`, { cause: new Error(echo) }); };
  test.each<[string, (echo: string) => Promise<Response>]>([
    ["Key 不对", answered(401)], ["请求不对", answered(400)], ["限流", answered(429)], ["对方出错", answered(500)], ["回答不是 JSON", answered(200)], ["断网", cut],
  ])("%s：Key 不会出现在日志和报错里", async (_, reply) => {
    for (const secret of ["sk-0123456789abcdef", "another-kind-of-key-0123"]) {
      const log: RunLog[] = [];
      const g = openGate({ apiKey: secret, waitMs: 1, send: () => reply(`bad key ${secret}`) });
      const caller: Caller = { visitorId: "甲", pretendPrimaryDown: false, log: entry => void log.push(entry) };
      const error = await summarize([turn("在吗")], null, g, caller).then(() => null, (e: Error) => e);
      expect(error).toBeInstanceOf(Error);
      expect(log.length).toBeGreaterThan(0);
      expect(JSON.stringify([log, error!.message, error!.stack, String(error!.cause)])).not.toContain(secret);
    }
  });
});

// ---------- 回答、摘要、看图 ----------

const NOW = "2026-12-18T14:10:00+08:00";
const caller = (log: RunLog[] = []): Caller => ({ visitorId: "甲", pretendPrimaryDown: false, log: entry => void log.push(entry) });
const turn = (text: string, more: Partial<ChatTurn> = {}): ChatTurn => ({ id: text, projectId: "bridge", role: "林可", text, at: NOW, quotes: [], suggestMaterial: null, ...more });

describe("回答", () => {
  /** 手写的资料，只按词找 */
  const lookup = (): Lookup => {
    const { materials, product } = B();
    const hit = (text: string, query: string) => query.split(/\s+/).some(word => word && text.includes(word));
    return {
      facts: query => goodResult().facts.filter(f => hit(f.subject + f.statement, query)),
      materials: query => materials.flatMap(m => m.text.split("\n").filter(line => hit(line, query)).map(text => ({ materialId: m.id, title: m.title, time: m.time, text }))),
      product: query => product.split("\n").filter(line => hit(line, query)),
    };
  };
  const nothing: Lookup = { facts: () => [], materials: () => [], product: () => [] };
  const ask = (question: string, g: ModelGate, more: Partial<Parameters<typeof answer>[0]> = {}, who = caller()) =>
    answer({ question, now: NOW, lookup: lookup(), recent: [], summary: null, ...more }, g, who);
  const inSource = (q: { materialId: string; text: string }) => q.text.trim() !== "" && (q.materialId === PRODUCT_ID ? B().product : B().materials.find(m => m.id === q.materialId)?.text ?? "").includes(q.text);
  const look = (tool: string, query: string) => ({ tool, args: { query } });

  test("先查再答，出处能在原文里找到", async () => {
    const g = fakeGate();
    const r = await ask("价格", g);
    expect(r.text.trim()).not.toBe("");
    expect(r.quotes.length).toBeGreaterThan(0);
    expect(r.quotes.filter(q => !inSource(q))).toEqual([]);
    expect(g.requests.at(-1)!.found.length).toBeGreaterThan(0);
  });

  test("用了产品说明，出处写产品说明，原话找得到", async () => {
    const g = fakeGate({ replies: { 回答: q => (q.found.length ? { text: "定位附件要另外选配", facts: [], quotes: [/^[A-Z]\d+/.exec(q.found[0]!)![0]], suggest: null } : look("find_product", "定位附件")) } });
    const r = await ask("能定位吗", g);
    expect(r.quotes.map(q => q.materialId)).toEqual([PRODUCT_ID]);
    expect(r.quotes.filter(q => !inSource(q))).toEqual([]);
  });

  test("编的出处不带出来", async () => {
    const g = fakeGate({ replies: { 回答: q => (q.tools.length && !q.found.length ? look("find_facts", "价格") : { text: "已经谈妥了", facts: ["R99", "没有这条"], quotes: ["Y99", "他说都谈妥了"], suggest: null }) } });
    expect((await ask("谈妥了吗", g)).quotes).toEqual([]);
  });

  test("编了一个查不到的价：不说给她听", async () => {
    const g = fakeGate({ replies: { 回答: q => (q.tools.length && !q.found.length ? look("find_facts", "价格") : { text: "机器报十二万五", facts: ["R1"], quotes: [], suggest: null }) } });
    const r = await ask("机器报多少", g);
    expect(amounts(r.text), r.text).toEqual([]);
    expect(r.text.trim()).not.toBe("");
  });

  test("问到过时的说法：说明它不能用了、为什么", async () => {
    const old = goodResult().facts.find(f => f.status === "已过时" && amounts(f.statement).length)!;
    const g = fakeGate({ replies: { 回答: q => (q.found.length ? { text: `说的是${old.statement}`, facts: ["R1"], quotes: [], suggest: null } : look("find_facts", "价格")) } });
    const r = await ask("之前报的多少", g, { lookup: { ...nothing, facts: () => [old] } });
    expect(r.text).toMatch(/过时|不算|不能用|作废/);
    expect(r.text).toContain(old.reason!);
  });

  test("什么都查不到：不带出处，也不是空话", async () => {
    const r = await ask("他生日哪天", fakeGate(), { lookup: nothing });
    expect([r.quotes, r.text.trim() !== ""]).toEqual([[], true]);
  });

  test("最近 10 轮原样带上，更早的只带摘要", async () => {
    // 真闸口、假网络：看真正发出去的内容
    const bodies: string[] = [];
    const g = openGate({ apiKey: "sk-test", waitMs: 1, send: async (_url, init) => {
      bodies.push(String(init.body));
      const content = JSON.stringify({ text: "材料里没有", facts: [], quotes: [], suggest: null });
      return Response.json({ id: "1", object: "chat.completion", created: 0, model: "x", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    } });
    const recent = Array.from({ length: 10 }, (_, i) => turn(`第${i + 1}轮说的话`, { role: i % 2 ? "助手" : "林可" }));
    await ask("那后来呢", g, { recent, summary: "早先聊过怎么转交样例" });
    const said = recent.map(t => bodies[0]!.indexOf(t.text));
    expect(said.every((at, i) => at >= 0 && at > (said[i - 1] ?? -1)), said.join()).toBe(true); // 都在，先后没乱
    expect(bodies[0]).toContain("早先聊过怎么转交样例");
    expect(bodies[0]).toContain("那后来呢");
  });

  test("她说到了新情况，建议记成材料；没有就是空的", async () => {
    const suggest = (text: string | null) => fakeGate({ replies: { 回答: { text: "知道了", facts: [], quotes: [], suggest: text } } });
    expect((await ask("他刚来电话说改到周四", suggest("贺旭来电，改到周四"))).suggestMaterial).toBe("贺旭来电，改到周四");
    expect((await ask("现在什么情况", suggest(null))).suggestMaterial).toBeNull();
  });

  test("一直要用工具也会停；两个模型都坏了，说模型用不了", async () => {
    const g = fakeGate({ replies: { 回答: q => look("find_facts", `价格 ${q.found.length}`) } });
    const r = await ask("价格", g).catch((e: Error) => e);
    stopsInTime(g.requests);
    if (!(r instanceof Error)) expect(r.quotes.filter(q => !inSource(q))).toEqual([]);
    await expect(ask("价格", fakeGate({ down: "两个都坏" }))).rejects.toBeInstanceOf(ModelsDownError);
  });

  test("假装主模型出错时，提问也走备用", async () => {
    const log: RunLog[] = [];
    await ask("价格", fakeGate(), {}, { ...caller(log), pretendPrimaryDown: true });
    expect([log.length > 0, log.filter(l => l.model).every(l => l.usedFallback)]).toEqual([true, true]);
  });
});

describe("摘要和看图", () => {
  const LEAKY = "聊了报价，说是六万八，也就是68000元；定在12月21日周一下午五点前交，2026-12-22 开会";
  test("摘要里没有金额和日期，模型硬写也会被拿掉", async () => {
    for (const g of [fakeGate(), fakeGate({ replies: { 摘要: { summary: LEAKY } } })]) {
      const text = await summarize([turn(LEAKY)], "之前说过 6.8 万，12/21 前给", g, caller());
      expect(text.trim()).not.toBe("");
      expect(amounts(text), text).toEqual([]);
      expect(text).not.toMatch(/\d+\s*[月/-]\s*\d+|周[一二三四五六日]|[一二三四五六七八九十]+点/);
    }
  });

  test("以前的摘要和这几轮对话都交给模型，合成一份", async () => {
    const g = fakeGate();
    await summarize([turn("样例页怎么转交")], "早先聊过小表", g, caller());
    expect(g.requests[0]!.user).toContain("样例页怎么转交");
    expect(g.requests[0]!.user).toContain("早先聊过小表");
  });

  test("只有一个模型能看图：它坏了就说用不了，不找看不了图的模型硬猜", async () => {
    const image = { mime: "image/png", base64: "iVBORw0KGgo=" };
    const g = fakeGate({ replies: { 看图: { text: "图上写着：周一带样例" } } });
    expect(await imageToText(image, g, caller())).toContain("周一带样例");
    const bad = fakeGate({ down: "主模型" });
    await expect(imageToText(image, bad, caller())).rejects.toBeInstanceOf(ModelsDownError);
    expect(new Set(bad.requests.map(q => q.model)).size).toBe(1);
  });
});

// ---------- 写死的内容、连起来 ----------

test("提示词和代码里没有三个场景的人名、地名；提示词里也没有金额", () => {
  // 林可是使用者本人，可以写
  const NAMES = /贺旭|贺工|小贺|袁工|老袁|许嘉禾|许工|小许|闫姐|望桐|南渡|北洄|澄浦|沅砺|周岚|周老师|唐沐|小唐|魏巍|湾屿|砚湖|邱主任|吕师傅|老吕|CT-261/;
  const files = ["src/agent", "src/store"].flatMap(folder => readdirSync(folder, { recursive: true, encoding: "utf8" }).map(name => join(folder, name)))
    .filter(name => name.endsWith(".ts") && !/\.test\.ts$|testing/.test(name));
  expect(files.length).toBeGreaterThan(10);
  const code = (name: string) => readFileSync(name, "utf8").replace(/\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm, ""); // 注释里举例子不影响换客户
  expect(files.filter(name => NAMES.test(code(name)))).toEqual([]);
  expect(readFileSync("src/agent/prompts.ts", "utf8")).not.toMatch(NAMES);
  expect(amounts(readFileSync("src/agent/prompts.ts", "utf8")).map(a => a.raw)).toEqual([]);
});

describe("和资料库、排队连起来", () => {
  let dir: string;
  const open: { close(): void }[] = [];
  beforeAll(() => { mkdirSync(".data/tmp", { recursive: true }); dir = mkdtempSync(join(".data/tmp", "contract-flow-")); });
  afterAll(() => { for (const x of open) x.close(); rmSync(dir, { recursive: true, force: true }); });

  /** 从资料库取材料，跑流程，存回去。真正的接口也该这样接 */
  function office(name: string, g: FakeGate) {
    const path = join(dir, `${name}.db`);
    // 示例材料有一份预先跑好的结果，这里要数请求数，不用它
    cpSync("data/scene-b", join(dir, "data", "scene-b"), { recursive: true });
    const store = openStore(path, { dataDir: join(dir, "data") });
    const queue = openQueue(path, { heartbeatMs: 10, staleMs: 80, preparedIn: join(dir, "没有这个文件夹") });
    open.push(store, queue);
    const work = async ({ runId, visitorId: v, projectId, hooks }: Job) => {
      const { facts, todos, drafts } = store.knowledge(v, projectId);
      const { now, pretendPrimaryDown } = store.settings(v);
      const input: PipelineInput = { runId, visitorId: v, projectId, now: now ?? NOW, projects: store.projects(v), materials: store.materials(v), product: B().product, previous: { facts, todos, drafts }, people: store.people(v), habits: store.habits(v), pretendPrimaryDown };
      store.saveResult(v, projectId, runId, await runPipeline(input, hooks, g));
    };
    const end = queue.start(work);
    /** 点"整理"，等它完成，返回这次发了几个请求 */
    const tidy = async (v: string) => {
      const before = g.count;
      const answered = queue.enqueue(v, "bridge");
      if ("full" in answered) throw new Error("排满了");
      await expect.poll(() => queue.get(v, answered.run.id)!.state, { timeout: 10_000, interval: 5 }).toMatch(/完成|出错/);
      expect(queue.get(v, answered.run.id)).toMatchObject({ state: "完成", error: null, failed: [] });
      return g.count - before;
    };
    return { store, queue, end, tidy };
  }

  test("整理、再整理、加一份、去掉：请求数对得上；林可改过的都还在；两个访客互不影响", async () => {
    const g = fakeGate();
    const { store: s, end, tidy } = office("one", g);
    s.openVisitor("甲");
    s.openVisitor("乙");
    expect(await tidy("甲")).toBe(first.gate.count);
    expect(s.knowledge("甲", "bridge")).toMatchObject({ isStale: false, isSample: false, headline: first.result.headline });
    expect(await tidy("甲")).toBe(0);
    expect(s.knowledge("甲", "bridge").changes).toEqual([]);

    // 她改一条结论、勾掉一条、去掉一条、改一条消息
    const { facts, todos, drafts } = s.knowledge("甲", "bridge");
    const fact = facts.find(f => f.statement.startsWith("周一5点前给贺工"))!;
    s.editFact("甲", fact.id, { statement: "周一中午前给贺旭一页" });
    s.editTodo("甲", todos[0]!.id, { state: "已解决" });
    s.editTodo("甲", todos[1]!.id, { removed: true });
    s.editDraft("甲", drafts.at(-1)!.id, { body: "林可自己写的" });
    const kept = () => {
      const k = s.knowledge("甲", "bridge");
      return [k.facts.filter(f => f.confirmedByUser).map(f => f.statement), k.todos.find(t => t.key === todos[0]!.key)?.state, k.todos.filter(t => t.key === todos[1]!.key).map(t => t.removed), k.drafts.filter(d => d.editedByUser).map(d => d.body)];
    };
    const expected = [["周一中午前给贺旭一页"], "已解决", [true], ["林可自己写的"]];
    expect(kept()).toEqual(expected);
    await tidy("甲");
    expect(kept()).toEqual(expected);

    // 加一份只多读一份；去掉以后不发请求
    const reads = asked(g, "读材料").length;
    const added = s.addMaterial("甲", message("x", ["南渡那边也问过了，下个月再说"]));
    await tidy("甲");
    expect(asked(g, "读材料")).toHaveLength(reads + 1);
    expect(kept()).toEqual(expected);
    s.setMaterialRemoved("甲", added.id, true);
    expect(await tidy("甲")).toBe(0);
    expect(kept()).toEqual(expected);

    // 乙什么都没做过，也看不到甲的
    expect(s.knowledge("乙", "bridge").facts.some(f => f.confirmedByUser)).toBe(false);
    await tidy("乙");
    expect(s.knowledge("乙", "bridge").facts.map(f => f.statement).sort()).toEqual(first.result.facts.map(f => f.statement).sort());
    await end();
  });

  test("跑到一半点停止，再接着跑：总共发的请求和一次跑完一样多", async () => {
    let stopNow = () => {};
    let sent = 0;
    const g = fakeGate({ latency: 5, faults: () => { if (++sent === 9) stopNow(); return null; } });
    const { store: s, queue: q, end } = office("two", g);
    s.openVisitor("甲");
    const answered = q.enqueue("甲", "bridge");
    if ("full" in answered) throw new Error("排满了");
    const { id } = answered.run;
    stopNow = () => void q.stop("甲", id);
    await expect.poll(() => q.get("甲", id)!.state, { timeout: 10_000, interval: 5 }).toBe("停了");
    expect(sent).toBeLessThan(first.gate.count);
    q.resume("甲", id);
    await expect.poll(() => q.get("甲", id)!.state, { timeout: 10_000, interval: 5 }).toBe("完成");
    expect(sent).toBe(first.gate.count);
    expect(s.knowledge("甲", "bridge").facts).toHaveLength(first.result.facts.length);
    await end();
  });
});
