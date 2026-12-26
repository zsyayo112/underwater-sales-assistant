// 随便乱答：每一步都让假模型按格式胡说，名字乱填、编号乱写、原因留空、到处塞价格。
// 不管它怎么答，结果都要守规矩（见 eval/sound.ts），能用的稿子里不能有收件人不该看的价，林可改过的都还在。
// 随机数的种子是固定的，每次跑都一样。没过时会写明哪条规矩、第几号种子，把那个号单独拿出来就能重现。
import { expect, test } from "vitest";
import { loadScene } from "../eval/scene";
import { broken } from "../eval/sound";
import { amounts } from "../eval/words";
import { fakeGate, type FakeRequest } from "../src/agent/fake";
import { runPipeline } from "../src/agent/graph";
import type { ModelGate, ModelUse, PipelineHooks, PipelineInput, PipelineResult } from "../src/shared/contracts";
import { Topic } from "../src/shared/types";

// ---------- 随机数 ----------

/** 同一句话掷出来的总是一样。请求谁先到谁后到不一定，所以按问的内容来掷 */
function dice(from: string) {
  let seed = 0;
  for (let i = 0; i < from.length; i++) seed = Math.imul(seed ^ from.charCodeAt(i), 16777619) + 1;
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return {
    chance: (p: number) => next() < p,
    pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!,
    some: <T>(list: readonly T[]) => list.filter(() => next() < 0.5),
  };
}
type Dice = ReturnType<typeof dice>;

// ---------- 胡说 ----------

const NAMES = ["贺旭", "贺工", "袁工", "许嘉禾", "闫姐", "林可", "1号", "不明", "没听过的人", ""];
const WORDS = ["", "  ", "价格六万八", "68000", "今天全部谈妥了", "同一件事", "哪天给样例"];
const NUMBERS = [-1, 0, 1, 2, 3, 4, 5, 6, 8, 10, 15, 999];
const COLUMNS = ["桥名", "桥墩编号", "朝向", "拍摄时间", "原始文件名", "视频时间点", "现场备注"];

/** 直接按格式回答的几步：在假模型的回答上乱改 */
function scramble(reply: any, use: ModelUse, d: Dice) {
  if (use === "读") for (const f of reply.facts) {
    if (d.chance(0.3)) f.who = d.pick([...NAMES, null]);
    if (d.chance(0.5)) f.audience = d.some(NAMES);
    if (d.chance(0.2)) f.rule = !f.rule;
    if (d.chance(0.3)) f.secret = !f.secret;
    if (d.chance(0.2)) f.subject = d.pick(WORDS);
    if (d.chance(0.1)) f.statement = d.pick(WORDS);
    if (d.chance(0.2)) f.quotes = [{ line: d.pick(NUMBERS), text: d.pick([...WORDS, f.quotes[0].text.slice(0, 3)]) }];
    if (d.chance(0.1)) f.other = d.pick(["南渡", "望桐桥", "没听过的项目", ""]);
    if (d.chance(0.3)) f.follow = d.pick(["答应了要做", "没问清", "在等别人", null]);
    if (d.chance(0.05)) f.command = true;
    if (d.chance(0.2)) f.topic = d.pick(Topic.options);
  }
  if (reply.groups) {
    const groups: { subject: string; items: object[] }[] = [];
    for (const { no } of reply.groups.flatMap((g: any) => g.items)) {
      if (!groups.length || d.chance(0.4)) groups.push({ subject: d.pick(WORDS), items: [] });
      d.pick(groups).items.push({ no: d.chance(0.1) ? d.pick(NUMBERS) : no, as: d.pick(["现在", "同样", "旧说法", "拿不准"]), reason: d.pick([null, "", "后来改了"]) });
    }
    reply.groups = groups.filter(g => g.items.length);
  }
  if (use === "合并" && reply.problems) reply.problems = Array.from({ length: 6 }, () => ({ no: d.pick(NUMBERS), because: d.pick(NUMBERS), as: d.pick(["不能用", "拿不准", "重复"]), reason: d.pick(["", "数量变了"]) }));
  if (use === "挑错") reply.problems = d.some([{ sentence: "您好", why: "" }, { sentence: "编的一句话", why: "不行" }]);
}

const randomWrite = (d: Dice) => ({ to: d.pick(NAMES), via: d.pick([null, null, ...NAMES]), kind: d.pick(["消息", "一页资料"]), sheet: d.pick([null, "B1", "B9"]), columns: d.pick([null, ["甲", "乙"]]) });

function randomTodos({ user }: FakeRequest, d: Dice) {
  const labels = [...user.matchAll(/^(R\d+)\. /gm)].map(m => m[1]!).slice(0, 6);
  const one = () => ({
    what: d.pick(["样例页", "报价", "", "一条|消息", "一条消息"]), action: d.pick(["发送", "询问", "报价", "等回复", "其他"]), to: d.pick([...NAMES, null]), title: d.pick([...WORDS, "给他发一条消息"]),
    due: d.pick([null, "", "2026-12-21", "2026-12-21T17:00:00+08:00", "2026-12-21 17:00", "下周一", "2026-13-45", "2026-12-21T09:00:00Z"]), dueText: d.pick([null, "", "报价之前"]),
    state: d.pick(["要做", "在等"]), waitingFor: d.pick([...NAMES, null]), after: d.some(["样例页", "报价", "没有这件事", ""]), why: d.pick(WORDS),
    facts: d.some([...labels, "R999", "乱写"]), write: [randomWrite(d), randomWrite(d)].slice(0, d.pick([0, 1, 2])),
  });
  return { headline: d.pick(WORDS), todos: Array.from({ length: 8 }, one) };
}

const randomPaper = (d: Dice) => ({
  title: d.pick([...WORDS, "一页样例"]),
  body: d.pick(["您好，费用六万八。周一见。", "您好，周一见。", "", "机器按六八那个价报。", "12/21（周三）见。", "您好。"]),
  sheet: d.pick([null, { heading: d.pick(WORDS), notice: "样例", columns: d.pick([["甲", "乙"], COLUMNS]), rows: [["一"], ["", "", "", "", "", "", "六万八"]] }]),
  facts: d.some(["R1", "R2", "R999", "乱写"]),
});

function wildGate(seed: string): ModelGate {
  const rolled = (q: FakeRequest) => dice(seed + q.user);
  const inner = fakeGate({ replies: { 列待办: q => randomTodos(q, rolled(q)), 写稿: q => randomPaper(rolled(q)) } });
  return {
    chat: (use, caller) => inner.chat(use, caller),
    async json(req, caller) {
      const reply: any = structuredClone(await inner.json(req, caller));
      scramble(reply, req.use, dice(seed + req.use + req.user));
      return req.schema.parse(reply);
    },
  };
}

// ---------- 整理两次 ----------

function tidy(input: PipelineInput, seed: string): Promise<PipelineResult> {
  const saved = new Map<string, Promise<unknown>>();
  const hooks: PipelineHooks = {
    signal: new AbortController().signal,
    once: <T>(key: string, make: () => Promise<T>) => { if (!saved.has(key)) saved.set(key, make()); return saved.get(key) as Promise<T>; },
    progress: () => {},
    log: () => {},
  };
  return runPipeline(input, hooks, wildGate(seed));
}

/** 林可改过几处：确认几条结论，勾掉、去掉几条待办，改写几份稿子 */
const herEdits = ({ facts, todos, drafts }: PipelineResult, d: Dice): PipelineInput["previous"] => ({
  facts: facts.map(f => (d.chance(0.2) ? { ...f, confirmedByUser: true } : f)),
  todos: todos.map(t => (d.chance(0.3) ? { ...t, state: "已解决", editedByUser: true } : d.chance(0.2) ? { ...t, removed: true } : t)),
  drafts: drafts.map(x => (d.chance(0.5) ? { ...x, body: "她自己写的", editedByUser: true } : x)),
});

/** 她改过的，再整理以后不见了或者被改了的 */
function lostEdits(before: PipelineInput["previous"], now: PipelineResult): string[] {
  return [
    ...before.facts.filter(f => f.confirmedByUser && !now.facts.some(x => x.id === f.id && x.statement === f.statement)).map(f => `她确认过的结论不见了：${f.statement}`),
    ...before.todos.filter(t => t.editedByUser && !now.todos.some(x => x.id === t.id && x.state === t.state)).map(t => `她勾掉的待办变了：${t.title}`),
    ...before.todos.filter(t => t.removed && now.todos.some(x => x.key === t.key && !x.removed)).map(t => `她去掉的待办又冒出来：${t.title}`),
    ...before.drafts.filter(x => x.editedByUser && !now.drafts.some(y => y.id === x.id && y.body === x.body)).map(x => `她改过的稿子变了：${x.title}`),
  ];
}

/** 标着"可以用"、会到袁工手里、又带着价的稿子 */
const pricesToOwner = ({ drafts }: PipelineResult) => drafts
  .filter(d => d.status === "可以用" && [d.to, d.via].includes("袁工"))
  .map(d => JSON.stringify([d.title, d.body, d.sheet]))
  .filter(text => amounts(text).length || text.includes("六八"))
  .map(text => `能用的稿子把价给了袁工：${text}`);

test.each([["scene-b", 14], ["scene-a", 4], ["scene-c", 4]])("%s 胡说 %i 遍，每遍整理两次：都守规矩，价格不漏，林可改过的都还在", async (name, times) => {
  const { input } = loadScene(name);
  const found: Record<string, string> = {};
  for (let n = 1; n <= times; n++) {
    const one = await tidy(input, `第一次 ${n}`);
    const previous = herEdits(one, dice(`她改的 ${n}`));
    const next = { ...input, runId: "第二次", previous };
    const two = await tidy(next, `第二次 ${n}`);
    const problems = [...broken(one, input), ...pricesToOwner(one), ...broken(two, next), ...pricesToOwner(two), ...lostEdits(previous, two)];
    for (const p of problems) {
      const rule = p.split("：")[0]!;
      found[rule] ??= `例如第 ${n} 号：${p.slice(rule.length + 1, rule.length + 80)}`;
    }
  }
  expect(found, JSON.stringify(found, null, 1)).toEqual({});
}, 60_000);
