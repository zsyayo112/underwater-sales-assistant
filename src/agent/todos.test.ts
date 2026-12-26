// 列待办：模型列得不对时，代码怎么核对、怎么补。用场景 B 的材料，改坏其中一件事。
import { describe, expect, test } from "vitest";
import type { PipelineInput, PipelineResult } from "../shared/contracts";
import type { Fact, Material } from "../shared/types";
import { fakeGate, type FakeRequest } from "./fake";
import { Roster } from "./names";
import type { Merged } from "./nodes/merge";
import { planTodos } from "./nodes/todos";
import { openRun } from "./run";
import { bench, ready } from "./testing/bench";
import { replies } from "./testing/scene-b";
import { memoryHooks } from "./try";

type Todo = Record<string, unknown> & { action: string; to?: string; state: string };
type Matter = { what: string; from: string[]; skip?: string; todos: Todo[] };
const goodPlan = replies.列待办 as (q: FakeRequest) => { headline: string; matters: Matter[] };

/** 照场景 B 写好的来，只改其中一件事。改法返回什么，这件事就换成什么；round 是第几次列 */
async function planWith(what: string, change: (matter: Matter, round: number) => Partial<Matter>) {
  let round = 0;
  const { gate, log, run } = bench({ replies: { 列待办: q => {
    round++;
    const { headline, matters } = goodPlan(q);
    return { headline, matters: matters.map(m => (m.what === what ? { ...m, ...change(m, round) } : m)) };
  } } });
  const result = await run();
  return { result, log, asked: gate.requests.filter(q => q.step === "列待办"), requests: gate.requests };
}

const keys = (r: PipelineResult) => r.todos.map(t => t.key);
const todo = (r: PipelineResult, key: string) => r.todos.find(t => t.key === key)!;
const pageFor = (r: PipelineResult) => r.drafts.find(d => d.kind === "一页资料");
const SEND = "样例页|发送|贺旭";
const ASK = "拍桥的价格|询问|闫姐";
const QUOTE = "机器报价|报价|贺旭";

describe("列得不对，说清哪里不对，请它重列", () => {
  test("要现在就把价发出去，可记录里没有写是多少钱", async () => {
    const { result, asked } = await planWith("机器报价", (m, round) => (round > 1 ? {} : { todos: [{ ...m.todos[1]!, state: "要做", waitingFor: undefined }] }));
    expect(asked).toHaveLength(2);
    expect(asked[1]!.user).toMatch(/上一次的问题[\s\S]*“机器报价”要现在就把价发出去，可是依据的记录里没有写是多少钱/);
    expect(keys(result)).toEqual(keys((await ready()).first));
  });

  test("没有价却要现在就报：说了也不改，或者前面有一条正要去问，代码都让它等着，不会写出一条“价格发你了”", async () => {
    const quote = (m: Matter): Todo => ({ ...m.todos[1]!, state: "要做", waitingFor: undefined, write: [{ to: "贺旭", kind: "消息", about: "把机器的价格发他" }] });
    const stubborn = await planWith("机器报价", m => ({ todos: [quote(m)] }));
    const settled = (m: Matter) => [m.from.at(-1)!]; // 只写报给谁的那条，不写还在等他回的那条
    const askFirst = (to: string) => planWith("机器报价", m => ({ todos: [{ ...m.todos[0]!, action: "询问", to, title: "问机器的价怎么算", state: "要做", waitingFor: undefined, facts: settled(m) }, quote(m)] }));
    const asking = await askFirst("闫姐");
    expect([stubborn.asked.length, asking.asked.length]).toEqual([2, 1]);
    expect(todo(stubborn.result, QUOTE)).toMatchObject({ state: "在等", waitingFor: "贺旭", draftId: null });
    expect(todo(asking.result, QUOTE)).toMatchObject({ state: "在等", after: ["机器报价|询问|闫姐"], draftId: null });

    // 价是要报给贺旭的，问贺旭问不出来：请它改成问自己公司里管价的人
    const wrongPerson = await askFirst("贺旭");
    expect(wrongPerson.asked[1]!.user).toMatch(/“机器报价”要现在就把价发出去[^\n]*先写一条去问自己公司里管价的人/);
    expect(todo(wrongPerson.result, QUOTE)).toMatchObject({ state: "在等", draftId: null });
  });

  test("答应先给个大概的数，记录里没有写是多少，也是没有价：先去问管价的同事，不改的话代码让它等着", async () => {
    const rough = (m: Matter, more: Partial<Todo> = {}): Todo => ({ action: "发送", to: "贺旭", title: "发个大概的数给贺旭", why: "他周五中午前要。", state: "要做", facts: [m.from.at(-1)!], write: [{ to: "贺旭", kind: "消息", about: "把大概的数发他" }], ...more });
    const { result, asked } = await planWith("机器报价", m => ({ todos: [rough(m)] }));
    expect(asked[1]!.user).toMatch(/“机器报价”要现在就把价发出去，可是依据的记录里没有写是多少钱/);
    expect(todo(result, "机器报价|发送|贺旭")).toMatchObject({ state: "在等", waitingFor: "管价的同事", draftId: null });
  });

  test("对方发来一张大半空着的表，却没有谁要交它；改好以后没写照哪份表，也认得出就是那份", async () => {
    const { result, asked } = await planWith("样例页", (m, round) => {
      const [message, page] = m.todos[0]!.write as object[];
      return { todos: [{ ...m.todos[0]!, write: round > 1 ? [message, { ...page, sheet: null }] : [message] }] };
    });
    expect(asked[1]!.user).toMatch(/大半还空着，是给我们照着填了交出去的，可是没有哪条待办要交它[^\n]*sheet 写 B1/);
    expect(pageFor(result)!.sheet!.columns).toHaveLength(7);
  });

  test("已经有一份资料要交，只是没写照哪份表：认得出就是那份，不用请它重列。提醒了，它反而会另列一份一样的", async () => {
    const { result, asked } = await planWith("样例页", m => {
      const [message, page] = m.todos[0]!.write as object[];
      return { todos: [{ ...m.todos[0]!, write: [message, { ...page, sheet: null }] }] };
    });
    expect(asked).toHaveLength(1);
    expect(pageFor(result)!.sheet!.columns).toHaveLength(7);
  });

  test("期限另有一栏，标题开头不再写一遍；没填期限的留着，别的“前”也不动", async () => {
    const titled = async (title: string, more: Partial<Todo> = {}) => todo((await planWith("样例页", m => ({ todos: [{ ...m.todos[0]!, title, ...more }] }))).result, SEND).title;
    for (const when of ["周一五点前", "周一（12/21）17:00 前，", "12/21 17:00前", "明天下班前", "下周一中午12点前"]) expect(await titled(`${when}发一页样例给贺旭`)).toBe("发一页样例给贺旭");
    expect(await titled("周一前发一页样例给贺旭", { due: null, dueText: null })).toBe("周一前发一页样例给贺旭");
    expect(await titled("把之前那页样例发给贺旭")).toBe("把之前那页样例发给贺旭");
    expect(await titled("提前发一页样例给贺旭")).toBe("提前发一页样例给贺旭");
  });

  test("标题写着“问研发……”“问贺工……”，忘了另外写问谁：就是问他，消息照样写好", async () => {
    const askedAs = async (title: string) => (await planWith("点照片跳到视频", m => ({ todos: [{ ...m.todos[0]!, to: undefined, title }] }))).result;
    const r = await askedAs("问研发点照片能不能跳视频");
    expect(todo(r, "点照片跳到视频|询问|研发").draftId).toBe(r.drafts.find(d => d.to === "研发")!.id);
    expect(keys(await askedAs("去问贺工：点照片要跳多准"))).toContain("点照片跳到视频|询问|贺旭");
    expect(keys(await askedAs("问清楚点照片能不能跳"))).toContain("点照片跳到视频|询问|自己");
  });

  test("标着要跟进的没有交代，请它补；写清了为什么不用做，就不用列，也留下记录", async () => {
    const forgot = await planWith("点照片跳到视频", (_m, round) => (round > 1 ? {} : { todos: [] }));
    expect(forgot.asked[1]!.user).toMatch(/这条要跟进，还没有交代[^\n]*点照片/);
    expect(keys(forgot.result)).toContain("点照片跳到视频|询问|研发");
    const dropped = await planWith("点照片跳到视频", () => ({ todos: [], skip: "研发已经答过了" }));
    expect(dropped.asked).toHaveLength(1);
    expect(keys(dropped.result).join()).not.toContain("点照片");
    expect(dropped.log.some(l => l.text.includes("没有列成待办：点照片跳到视频。研发已经答过了"))).toBe(true);
  });

  test("两样东西的价混成了一件事：有一条要跟进的没归进去，请它分开列", async () => {
    const { result, asked } = await planWith("拍桥的价格", (m, round) => (round > 1 ? {} : { what: "机器的价", from: m.from.slice(1) }));
    expect(asked[1]!.user).toMatch(/要跟进的“拍桥的价格”没有归进哪件事，只写在“机器的价”的依据里。它说的要是另一样东西，就给它另列一件事/);
    expect(keys(result)).toContain(ASK);
  });

  test("答应了的事，凭空列成了等别人：请它改，要写的内容一份不少", async () => {
    const { result, asked } = await planWith("样例页", (m, round) => (round > 1 ? {} : { todos: [{ ...m.todos[0]!, action: "等回复", to: "许嘉禾", title: "等许嘉禾把空格补齐", state: "在等", waitingFor: "许嘉禾", write: [] }, { ...m.todos[0]!, state: "在等", waitingFor: "许嘉禾", write: [] }] }));
    expect(asked[1]!.user).toContain("“样例页”写了要等人回复，可是归进来的记录里，没有一条说在等他");
    expect(todo(result, SEND)).toMatchObject({ state: "要做", after: [] });
    expect(pageFor(result)).toMatchObject({ to: "袁工", status: "可以用" });
  });

  test("发给同一个人的，列成了两件事，时间一样或者有一份没写时间：请它看看是不是同一份东西", async () => {
    const twice = (due?: string) => planWith("点照片跳到视频", (m, round) => (round > 1 ? {} : { what: "一页样例", todos: [...m.todos, { action: "发送", to: "贺旭", title: "把一页样例交给贺旭", due, state: "要做", why: "答应过", facts: m.from }] }));
    for (const due of ["2026-12-21T17:00:00+08:00", undefined]) {
      const { result, asked } = await twice(due);
      expect(asked[1]!.user).toContain("“样例页”和“一页样例”都是发给同一个人的");
      expect(keys(result).filter(k => k.includes("|发送|"))).toEqual([SEND]);
    }
    // 写明了是两个时间的，就是两份；一份报价、一份样例，也是两份
    expect((await twice("2026-12-25")).asked).toHaveLength(1);
    const quote = await planWith("点照片跳到视频", m => ({ what: "南边那段的价", todos: [...m.todos, { action: "发送", to: "贺旭", title: "把南边那段怎么报价跟他说一声", state: "要做", why: "答应过", facts: m.from, write: [] }] }));
    expect(quote.asked.flatMap(q => q.user.match(/.*都是发给同一个人的.*/g) ?? [])).toEqual([]);
  });

  test("问过了、正等他答复的：给模型标明在等哪条；它还要再问他一遍的，去掉；拿这条去问别人的，留着", async () => {
    const fact = (id: string, statement: string, who: string): Fact => ({
      id, projectId: "p", topic: "价格", subject: id, statement, status: "有效", rule: false, who, time: "2026-01-05T09:00:00+08:00",
      quotes: [{ materialId: "m", text: statement }], audience: [], replacedBy: null, reason: null, confirmedByUser: false,
    });
    const step = (action: string, to: string, no: string) => ({ action, to, title: `${action}${to}`, state: action === "询问" ? "要做" : "在等", why: "", facts: [no] });
    const gate = fakeGate({ replies: { 列待办: { headline: "", matters: [{ what: "机器", from: ["R2"], todos: [step("等回复", "周工", "R2"), step("询问", "周工", "R1"), step("询问", "孔工", "R1")] }] } } });
    const input = { runId: "1", visitorId: "v", projectId: "p", now: "2026-01-05T10:00:00+08:00", projects: [], materials: [], product: "", previous: { facts: [], todos: [], drafts: [] }, people: [], habits: [], pretendPrimaryDown: false } satisfies PipelineInput;
    const facts = [fact("按哪套报", "问周工机器按哪套报，他还没答", "林可"), fact("等他回", "周工说问了再回", "周工")];
    const material = { id: "m", projectId: "p", kind: "chat", title: "聊天", time: "2026-01-05T09:00:00+08:00", text: "" } as Material;
    const plan = await planTodos(openRun(input, memoryHooks(), gate), [material], { facts, follow: { 等他回: "在等别人" }, asked: { 按哪套报: "等他回" } }, new Roster(["周工", "孔工"]));
    expect(gate.requests[0]!.user).toMatch(/^R1\. .*【已经问过了，正在等 R2 的答复，不要再问】$/m);
    expect(plan.todos.map(t => t.key)).toEqual(["机器|等回复|周工", "机器|询问|孔工"]);
  });

  test("要报给一个不能知道这个价的人：说清能告诉的是谁，请它重列；记录旁边本来就写着能告诉谁", async () => {
    const price: Fact = {
      id: "价", projectId: "p", topic: "价格", subject: "检查的价", statement: "只做东段 2.1 万元", status: "有效", rule: false, who: "柳姐", time: "2026-01-05T09:00:00+08:00",
      quotes: [{ materialId: "m", text: "东段2.1万，可以报给周工，孔工那边你别直接发" }], audience: ["柳姐", "周工"], replacedBy: null, reason: null, confirmedByUser: false,
    };
    let round = 0;
    const gate = fakeGate({ replies: { 列待办: () => ({ headline: "", matters: [{ what: "检查的价", from: ["R1"], todos: [{ action: "报价", to: round++ ? "周工" : "孔工", title: "报检查的价", state: "要做", why: "", facts: ["R1"] }] }] }) } });
    const input = { runId: "1", visitorId: "v", projectId: "p", now: "2026-01-05T10:00:00+08:00", projects: [], materials: [], product: "", previous: { facts: [], todos: [], drafts: [] }, people: [], habits: [], pretendPrimaryDown: false } satisfies PipelineInput;
    const material = { id: "m", projectId: "p", kind: "chat", title: "聊天", time: "2026-01-05T09:00:00+08:00", text: "" } as Material;
    const plan = await planTodos(openRun(input, memoryHooks(), gate), [material], { facts: [price], follow: { 价: "答应了要做" } }, new Roster(["周工", "孔工", "柳姐"]));
    const users = gate.requests.filter(q => q.step === "列待办").map(q => q.user);
    expect(users[0]).toMatch(/^R1\. .*2\.1 万元.*【要跟进：答应了要做，这个数只能告诉柳姐、周工】$/m);
    expect(users[1]).toContain("“检查的价”写了要给孔工，可是依据的记录一条都不能告诉他，能告诉的只有柳姐、周工");
    expect(plan.todos.map(t => t.key)).toEqual(["检查的价|报价|周工"]);
  });

  test("是他在问我们，却列成了去问他、等他回：说清弄反了，请它重列；不改就由代码改成回他；漏了也由代码补上", async () => {
    const asked: Fact = {
      id: "问", projectId: "p", topic: "其他", subject: "保修几年", statement: "周工问保修几年，还没答他", status: "有效", rule: false, who: "周工", time: "2026-01-05T09:00:00+08:00",
      quotes: [{ materialId: "m", text: "你们保修几年？" }], audience: ["周工", "孔工"], replacedBy: null, reason: null, confirmedByUser: false,
    };
    const input = { runId: "1", visitorId: "v", projectId: "p", now: "2026-01-05T10:00:00+08:00", projects: [], materials: [], product: "", previous: { facts: [], todos: [], drafts: [] }, people: [], habits: [], pretendPrimaryDown: false } satisfies PipelineInput;
    const material = { id: "m", projectId: "p", kind: "chat", title: "聊天", time: "2026-01-05T09:00:00+08:00", text: "" } as Material;
    const plan = async (...rounds: object[][]) => {
      let round = 0;
      const gate = fakeGate({ replies: { 列待办: () => ({ headline: "", matters: [{ what: "保修", from: ["R1"], todos: rounds[Math.min(round++, rounds.length - 1)] }] }) } });
      const { todos, jobs } = await planTodos(openRun(input, memoryHooks(), gate), [material], { facts: [asked], follow: { 问: "要回答" } }, new Roster(["周工", "孔工"]));
      return { todos: todos.map(t => [t.key, t.title, t.state]), jobs: jobs.map(j => [j.to, j.about]), users: gate.requests.filter(q => q.step === "列待办").map(q => q.user) };
    };
    const askHim = { action: "询问", to: "周工", title: "问周工保修几年", state: "要做", why: "", facts: ["R1"], write: [{ to: "周工", kind: "消息", about: "问他保修几年" }] };
    const waitHim = { action: "等回复", waitingFor: "周工", title: "等周工回保修几年", state: "在等", why: "", facts: ["R1"] };
    const answer = { action: "发送", to: "周工", title: "回周工保修几年", state: "要做", why: "", facts: ["R1"] };

    const fixed = await plan([askHim], [answer]);
    expect(fixed.users[0]).toMatch(/^R1\. .*【要跟进：要回答，是周工在问我们】$/m);
    expect(fixed.users[1]).toMatch(/“问周工保修几年”弄反了：“保修几年”是周工在问我们，要回答他/);
    expect(fixed.todos).toEqual([["保修|发送|周工", "回周工保修几年", "要做"]]);
    for (const wrong of [askHim, waitHim]) {
      const { todos, jobs } = await plan([wrong]);
      expect(todos).toEqual([["保修|发送|周工", "回周工：保修几年", "要做"]]);
      expect(jobs).toEqual([["周工", "回答他问的：周工问保修几年，还没答他"]]);
    }
    expect((await plan([])).todos).toEqual([["保修几年|发送|周工", "回周工：保修几年", "要做"]]);
    // 先去问自己公司的人，不算弄反
    expect((await plan([{ ...askHim, to: "孔工", title: "问孔工保修几年", write: [] }, { ...answer, state: "在等", waitingFor: "孔工" }])).users).toHaveLength(1);
  });

  /** 一条记录，和一份只有它的材料 */
  const alone = (more: Partial<Fact>): Fact => ({
    id: "事", projectId: "p", topic: "其他", subject: "这件事", statement: "", status: "有效", rule: false, who: "周工", time: "2026-01-05T09:00:00+08:00",
    quotes: [{ materialId: "m", text: "原话" }], audience: ["周工", "孔工"], replacedBy: null, reason: null, confirmedByUser: false, ...more,
  });
  const input = { runId: "1", visitorId: "v", projectId: "p", now: "2026-01-05T10:00:00+08:00", projects: [], materials: [], product: "", previous: { facts: [], todos: [], drafts: [] }, people: [], habits: [], pretendPrimaryDown: false } satisfies PipelineInput;
  const material = { id: "m", projectId: "p", kind: "chat", title: "聊天", time: "2026-01-05T09:00:00+08:00", text: "" } as Material;
  /** 每一遍列出来的 matters 依次是 rounds 里的；look 是再看一眼时怎么答 */
  async function listed(facts: Fact[], follow: Merged["follow"], rounds: object[][], previous: PipelineInput["previous"]["todos"] = [], requote: Merged["requote"] = {}, look: (q: FakeRequest) => object | undefined = () => undefined) {
    let round = 0;
    const gate = fakeGate({ replies: { 列待办: () => ({ headline: "", matters: rounds[Math.min(round++, rounds.length - 1)] }), 再看一眼: look } });
    const plan = await planTodos(openRun({ ...input, previous: { ...input.previous, todos: previous } }, memoryHooks(), gate), [material], { facts, follow, requote }, new Roster(["周工", "孔工", "柳姐"]));
    return { ...plan, asked: gate.requests.filter(q => q.step === "列待办").map(q => q.user), looked: gate.requests.filter(q => q.step === "再看一眼").map(q => q.user) };
  }

  describe("列好了再看一眼", () => {
    const facts = [
      alone({ id: "问", subject: "拿去做什么", statement: "孔工问客户拿去做什么，还没答他", who: "孔工" }),
      alone({ id: "用", subject: "用途", statement: "周工拿去跟水位对着看" }),
      alone({ id: "图", subject: "原图", statement: "周工要原图；柳姐说原图她那儿有" }),
    ];
    const follow = { 问: "要回答", 图: "答应了要做" } as const;
    const todo = (action: string, to: string, title: string, no: string, more: object = {}) => ({ action, to, title, state: "要做", why: "", facts: [no], write: [], ...more });
    const askUse = todo("询问", "周工", "问周工拿去做什么", "R1");
    const tellUse = { ...todo("发送", "孔工", "回孔工拿去做什么", "R1"), state: "在等", waitingFor: "周工" };
    const sendPicture = (more: object = {}) => todo("发送", "周工", "发原图给周工", "R3", more);
    const matters = (use: object[], picture: object[]) => [{ what: "用途", from: ["R1"], todos: use }, { what: "原图", from: ["R3"], todos: picture }];
    const look = ({ user }: FakeRequest) => (user.includes("问周工拿去做什么") ? { because: ["R2"], reason: "他拿去跟水位对着看。", whom: [], yes: true }
      : user.includes("发原图给周工") ? { because: ["R3"], reason: "原图还在柳姐那儿", whom: ["柳姐"], yes: true } : undefined);

    test("一条一条单独问，每次都带着全部记录；正在等的不用看", async () => {
      const { looked } = await listed(facts, follow, [matters([askUse, tellUse], [sendPicture()])]);
      expect(looked).toHaveLength(2);
      for (const user of looked) expect(user).toMatch(/^# 记录\n[\s\S]*R2\. 用途：周工拿去跟水位对着看/);
      expect(looked[0]).toMatch(/# 这一条\n询问，对周工：问周工拿去做什么[\s\S]*已经有答案了？$/);
      expect(looked[1]).toMatch(/# 这一条\n发送，对周工：发原图给周工[\s\S]*先等别人给东西、给答案？$/);
    });

    test("要问的早有答案，要发的还在别人手里：说清凭哪条、该找谁，请它重列", async () => {
      const better = matters([{ ...tellUse, state: "要做", waitingFor: null, facts: ["R1", "R2"] }], [todo("询问", "柳姐", "跟柳姐要原图", "R3"), { ...sendPicture(), state: "在等", waitingFor: "柳姐" }]);
      const { asked, todos } = await listed(facts, follow, [matters([askUse, tellUse], [sendPicture()]), better], [], {}, look);
      expect(asked).toHaveLength(2);
      expect(asked[1]).toMatch(/“问周工拿去做什么”不用问了，记录里已经有答案：他拿去跟水位对着看（看 R2）/);
      expect(asked[1]).toMatch(/“发原图给周工”还发不出去：原图还在柳姐那儿（看 R3）。先去跟柳姐要、去问[^\n]*这一条改成“在等”/);
      expect(todos.map(t => [t.key, t.state])).toEqual([["用途|发送|孔工", "要做"], ["原图|询问|柳姐", "要做"], ["原图|发送|周工", "在等"]]);
    });

    test("说了也不改，由代码改：不再去问，等着答案的马上能动手；还发不出去的先等着", async () => {
      const { todos, jobs } = await listed(facts, follow, [matters([askUse, tellUse], [sendPicture()])], [], {}, look);
      expect(todos.map(t => [t.key, t.state, t.waitingFor])).toEqual([["用途|发送|孔工", "要做", null], ["原图|发送|周工", "在等", "柳姐"]]);
      expect(todos[0]!.factIds).toEqual(["问", "用"]);
      expect(jobs.map(j => j.to)).toEqual(["孔工"]);
    });

    test("是他在问我们，看的时候却说要等他先给答案：转圈了，不算；还要等别人的，照样算", async () => {
      const reply = matters([{ ...tellUse, state: "要做", waitingFor: null, facts: ["R1", "R2"] }], []);
      const waitFor = (...whom: string[]) => listed(facts, { 问: "要回答" }, [reply], [], {}, () => ({ because: ["R1"], reason: "孔工还在等答案", whom, yes: true }));
      const circular = await waitFor("孔工");
      expect([circular.asked.length, circular.todos[0]!.state]).toEqual([1, "要做"]);
      const both = await waitFor("孔工", "柳姐");
      expect(both.asked[1]).toMatch(/先去跟柳姐要、去问/);
      expect(both.todos[0]).toMatchObject({ state: "在等", waitingFor: "柳姐" });
    });

    test("答应了哪天给的，照样要做，只请它写清还在等什么；说不出凭哪条的，不算", async () => {
      const promised = await listed(facts, follow, [matters([], [sendPicture({ due: "2026-01-06" })])], [], {}, look);
      expect(promised.asked[1]).toMatch(/“发原图给周工”还发不出去[^\n]*还是“要做”，about 里写清有了什么、还在等什么/);
      expect(promised.todos.find(t => t.key === "原图|发送|周工")!.state).toBe("要做");
      const unproved = await listed(facts, follow, [matters([{ ...tellUse, state: "要做", facts: ["R1", "R2"] }], [sendPicture()])], [], {}, q => ({ ...look(q), because: ["R9"], yes: true }));
      expect([unproved.asked.length, unproved.todos.at(-1)!.state]).toEqual([1, "要做"]);
    });
  });

  test("要给的那个人只写了一个字：多半是记的时候打错了，请它看看别的记录；不拿那个字当人名", async () => {
    const price = alone({ topic: "交付物", subject: "清单", statement: "清单要发到群里给周", audience: [] });
    const { asked, todos } = await listed([price], { 事: "答应了要做" }, [[{ what: "清单", from: ["R1"], todos: [{ action: "发送", to: "周", title: "发清单给周", state: "要做", why: "", facts: ["R1"], write: [{ to: "周", kind: "一页资料", about: "清单" }] }] }]]);
    expect(asked[1]).toMatch(/“发清单给周”的 to 只写了一个字“周”，不是谁的名字/);
    expect(todos[0]).toMatchObject({ to: null });
  });

  test("价是他跟我们要的，却去问他多少钱：不用请它重列，代码改成问管价的同事，后面报给他的也等这个人", async () => {
    const price = alone({ topic: "价格", subject: "设备的价", statement: "周工要设备的价，单独发给他" });
    const ask = (title: string) => ({ action: "询问", to: "周工", title, state: "要做", why: "", facts: ["R1"], write: [{ to: "周工", kind: "消息", about: "问他多少钱" }] });
    const quote = { action: "报价", to: "周工", title: "报设备的价给周工", state: "在等", waitingFor: "周工", why: "", facts: ["R1"] };
    const go = (fact: Fact, todo: object, follow: Merged["follow"] = { 事: "答应了要做" }) => listed([fact], follow, [[{ what: "设备的价", from: ["R1"], todos: [todo, quote] }]]);
    const { asked, todos, jobs } = await go(price, ask("问周工设备报价多少"));
    expect(asked).toHaveLength(1);
    expect(todos.map(t => [t.key, t.title, t.state, t.waitingFor])).toEqual([["设备的价|询问|管价的同事", "问管价的同事：设备的价", "要做", null], ["设备的价|报价|周工", "报设备的价给周工", "在等", "管价的同事"]]);
    expect(jobs.map(j => [j.to, j.about])).toEqual([["管价的同事", "问清楚了好报给周工：周工要设备的价，单独发给他"]]);
    // 他要价的那句没标要跟进，也认得出
    expect((await go(price, ask("问周工设备报价多少"), {})).todos[0]!.to).toBe("管价的同事");
    // 问他要哪种、几样的，价是他说出来的，事情本来就没问清的，都是该问他
    for (const [fact, title, follow] of [
      [price, "问周工要几套设备", undefined], [{ ...price, statement: "周工说 2.1 万能接受" }, "问周工报价行不行", undefined], [price, "问周工报价单怎么写", { 事: "没问清" }],
    ] as const) expect((await go(fact, ask(title), follow)).todos[0]!.to).toBe("周工");
  });

  test("说好要写一份清单，却只写了一句“清单发你了”：请它把清单也写出来", async () => {
    const list = alone({ topic: "交付物", subject: "要带的东西", statement: "周工要一份清单，写明要带哪些东西" });
    const send = (...write: object[]) => [{ what: "清单", from: ["R1"], todos: [{ action: "发送", to: "周工", title: "发清单给周工", state: "要做", why: "", facts: ["R1"], write }] }];
    const message = { to: "周工", kind: "消息", about: "清单发他了" };
    const { asked, jobs } = await listed([list], { 事: "答应了要做" }, [send(message), send(message, { to: "周工", kind: "一页资料", about: "要带哪些东西" })]);
    expect(asked[1]).toMatch(/“发清单给周工”要交一份写好的东西，可是 write 里只有消息/);
    expect(jobs.map(j => j.kind)).toEqual(["消息", "一页资料"]);
    expect((await listed([list], { 事: "答应了要做" }, [send(message, { to: "周工", kind: "一页资料", about: "要带哪些东西" })])).asked).toHaveLength(1);
  });

  test("要回他的话，依据里却只有他问的那一句：请它先把答案找出来", async () => {
    const facts = [alone({ id: "问", subject: "拿去做什么", statement: "孔工问客户拿去做什么，还没答他", who: "孔工" }), alone({ id: "答", subject: "用途", statement: "周工拿去跟水位对着看" })];
    const reply = (...cited: string[]) => [{ what: "用途", from: ["R1"], todos: [{ action: "发送", to: "孔工", title: "回孔工拿去做什么", state: "要做", why: "", facts: cited, write: [{ to: "孔工", kind: "消息", about: "说他拿去钓鱼" }] }] }];
    const { asked, todos, jobs } = await listed(facts, { 问: "要回答" }, [reply("R1"), reply("R1", "R2")]);
    expect(asked[1]).toMatch(/“回孔工拿去做什么”还没有答案：依据里只有孔工问的那一句/);
    expect(todos[0]!.factIds).toEqual(["问", "答"]);
    // 列的时候顺手写的答案不带过去，写的时候照记录找
    expect(jobs.map(j => j.about)).toEqual(["回答他问的：孔工问客户拿去做什么，还没答他"]);
    // 说了还是没找：客户说过要什么的那几条，由代码都给他
    const wants = { ...facts[1]!, topic: "客户要什么" as const };
    const stubborn = await listed([facts[0]!, wants], { 问: "要回答" }, [reply("R1")]);
    expect(stubborn.asked[1]).toContain("就是答案，先看 R2。");
    expect(stubborn.todos[0]).toMatchObject({ state: "要做", factIds: ["问", "答"] });
    // 只跟它说"还没答他"，它就真的回"还没问清楚"：给他的原话，说清答案在记录里
    expect(stubborn.jobs[0]!.about).toMatch(/^他问的是“.+”。答案从记录里找，客户说过拿去做什么/);
    expect(stubborn.jobs[0]!.about).not.toContain("还没答");
    // 问的就是客户自己，他说过的话不是答案
    expect((await listed([{ ...facts[0]!, who: "周工" }, wants], { 问: "要回答" }, [reply("R1")])).todos[0]!.factIds).toEqual(["问"]);
    expect((await listed(facts, { 问: "要回答" }, [reply("R1", "R2")])).asked).toHaveLength(1);
  });

  test("他问的是钱上的事，记录里还没有答案，列的时候却顺手编了一个：代码先写一条去问管价的同事，回他的等着", async () => {
    const facts = [alone({ id: "问", topic: "价格", subject: "怎么开票", statement: "周工问设备和检查能不能开在一张票上，还没答他" }), alone({ id: "要", subject: "设备", statement: "周工要一台设备" })];
    const reply = { action: "发送", to: "周工", title: "回周工怎么开票", state: "要做", why: "", facts: ["R1", "R2"], write: [{ to: "周工", kind: "消息", about: "两样分开开" }] };
    const matter = (...todos: object[]) => [[{ what: "开票", from: ["R1"], todos }]];
    const { asked, todos, jobs } = await listed(facts, { 问: "要回答" }, matter(reply));
    expect(asked[1]).toMatch(/“回周工怎么开票”还没有答案：依据里只有周工问的那一句/);
    expect(todos.map(t => [t.key, t.state, t.waitingFor])).toEqual([["开票|询问|管价的同事", "要做", null], ["开票|发送|周工", "在等", "管价的同事"]]);
    expect(jobs.map(j => [j.to, j.about])).toEqual([["管价的同事", "问清楚了好回他：周工问设备和检查能不能开在一张票上，还没答他"]]);
    // 已经列了去问谁的，就等他，不另外再问一遍
    const asking = await listed(facts, { 问: "要回答" }, matter({ action: "询问", to: "柳姐", title: "问柳姐怎么开票", state: "要做", why: "", facts: ["R1"] }, reply));
    expect(asking.todos.map(t => [t.key, t.waitingFor])).toEqual([["开票|询问|柳姐", null], ["开票|发送|周工", "柳姐"]]);
  });

  test("答应了哪天给个信儿的，东西还没齐也得到点就回：照样要做，写清还在等什么；要给的是价、价还没有的除外", async () => {
    const promise = alone({ id: "答应", subject: "原图和说明", statement: "周五中午前回周工，原图和说明能不能给", who: "林可" });
    const wait = (more: object = {}) => [[{ what: "原图", from: ["R1"], todos: [{ action: "发送", to: "周工", title: "发原图和说明给周工", due: "2026-01-09T12:00:00+08:00", state: "在等", waitingFor: "柳姐", why: "", facts: ["R1"], ...more }] }]];
    const { todos, jobs } = await listed([promise], { 答应: "答应了要做" }, wait());
    expect(todos[0]).toMatchObject({ state: "要做", waitingFor: null });
    expect(jobs[0]!.about).toMatch(/^先给他回个信：周五中午前回周工，原图和说明能不能给。.*还没有答案的照实说还在问谁/);
    for (const more of [{ title: "把价报给周工" }, { due: null }]) expect((await listed([promise], { 答应: "答应了要做" }, wait(more))).todos[0]).toMatchObject({ state: "在等", waitingFor: "柳姐" });
    // 是他自己说要的，她没答应过时间
    expect((await listed([{ ...promise, who: "周工" }], { 答应: "答应了要做" }, wait())).todos[0]).toMatchObject({ state: "在等" });
  });

  test("她问还有没有，他只答了“有的”：东西还在他那儿。没人去要，请它加一条；还是没加，由代码补上", async () => {
    const has = (answer: string, question = "上回那段原片还有吗") => alone({ id: "有", subject: "上回的原片", statement: "周工那边有上回的原片", who: "林可", quotes: [{ materialId: "m", text: question }, { materialId: "m", text: answer }] });
    const other = alone({ id: "别的", subject: "清单", statement: "周工要一份清单" });
    const list = [{ what: "清单", from: ["R1"], todos: [{ action: "发送", to: "周工", title: "发清单给周工", state: "要做", why: "", facts: ["R1"], write: [{ to: "周工", kind: "一页资料", about: "清单" }] }] }];
    const get = { what: "原片", from: ["R2"], todos: [{ action: "询问", to: "周工", title: "跟周工要原片", state: "要做", why: "", facts: ["R2"], write: [] }] };
    const go = (fact: Fact, ...rounds: object[][]) => listed([other, fact], { 别的: "答应了要做" }, rounds);

    const fixed = await go(has("有的"), list, [...list, get]);
    expect(fixed.asked[0]).toMatch(/^R2. .*【他只说了有，还没给过来，要用就得先跟他要】$/m);
    expect(fixed.asked[1]).toMatch(/这样东西他只说了有，还没给过来/);
    expect(fixed.todos.map(t => t.key)).toEqual(["清单|发送|周工", "原片|询问|周工"]);
    // 去要一样东西，不是问一件事：不用再看一眼"是不是早有答案了"
    expect(fixed.looked.filter(user => user.includes("跟周工要原片"))).toEqual([]);

    const stubborn = await go(has("有的"), list);
    expect(stubborn.todos.at(-1)).toMatchObject({ key: "上回的原片|询问|周工", title: "跟周工要：上回的原片", state: "要做" });
    expect(stubborn.jobs.at(-1)).toMatchObject({ to: "周工", about: "请他发过来：周工那边有上回的原片" });
    for (const fact of [has("没有了"), has("有的", "原片下午发我"), { ...has("有的"), who: "周工" }]) expect((await go(fact, list)).asked).toHaveLength(1);
  });

  test("问同一个部门的几个小问题合成一条，后面等它的照样等；问价的、问别人的、正在等的各是各的", async () => {
    const facts = ["连手机", "换镜头", "设备的价", "放水"].map(id => alone({ id, subject: id, statement: `${id}还没问`, topic: id === "设备的价" ? "价格" : "其他" }));
    const follow = Object.fromEntries(facts.map(f => [f.id, "没问清" as const]));
    const ask = (what: string, to: string, no: string, more: object = {}) => ({ action: "询问", to, title: `问${to}${what}`, state: "要做", why: "", facts: [no], write: [{ to, kind: "消息", about: `${what}行不行` }], ...more });
    const matters = [
      { what: "连手机", from: ["R1"], todos: [ask("连手机", "研发", "R1"), { action: "发送", to: "周工", title: "回周工能不能连手机", state: "在等", waitingFor: "研发", why: "", facts: ["R1"] }] },
      { what: "换镜头", from: ["R2"], todos: [ask("换镜头", "研发", "R2", { due: "2026-01-06" })] },
      { what: "设备的价", from: ["R3"], todos: [ask("设备的价", "研发", "R3")] },
      { what: "放水", from: ["R4"], todos: [ask("放水", "周工", "R4")] },
    ];
    const first = await listed(facts, follow, [matters]);
    const both = "要问研发的几个问题|询问|研发";
    expect(first.todos.map(t => t.key)).toEqual([both, "连手机|发送|周工", "设备的价|询问|研发", "放水|询问|周工"]);
    expect(first.todos[0]).toMatchObject({ title: "问研发 2 个问题", why: "连手机、换镜头", due: "2026-01-06", factIds: ["连手机", "换镜头"] });
    expect(first.todos[1]!.after).toEqual([both]);
    expect(first.jobs.filter(j => j.todoKey === both).map(j => j.about)).toEqual([expect.stringContaining("1. 连手机行不行；2. 换镜头行不行")]);

    // 去掉了合起来的那条，后来又多了一个问题：旧的还是不出现，新的看得到
    const more = [...facts, alone({ id: "防水", subject: "防水", statement: "防水还没问" })];
    const again = await listed(more, { ...follow, 防水: "没问清" }, [[...matters, { what: "防水", from: ["R5"], todos: [ask("防水", "研发", "R5")] }]], [{ ...first.todos[0]!, removed: true }]);
    expect(again.todos.filter(t => t.to === "研发").map(t => [t.key, t.removed])).toEqual([[both, true], ["设备的价|询问|研发", false], ["防水|询问|研发", false]]);
  });

  test("价要照新的情况重新问，却并进了别的东西的价里：请它单独列；还是不列，由代码补上；写了为什么不用做，就不再问", async () => {
    const price = (id: string, statement: string, more: Partial<Fact> = {}) => alone({ id, subject: `${id}的价`, topic: "价格", statement, who: "周工", ...more });
    const facts = [price("检查", "检查按两段重新算一个"), price("设备", "周工要设备的价"), price("原来", "只做东段怎么算，要问柳姐", { who: "林可", audience: ["柳姐"], status: "已过时", replacedBy: "检查" })];
    const ask = (to: string, title: string, ...cited: string[]) => ({ action: "询问", to, title, state: "要做", why: "", facts: cited });
    const mixed = { what: "设备的价", from: ["R1", "R2"], todos: [ask("管价的同事", "问管价的同事设备怎么报", "R1", "R2")] };
    const apart = { what: "检查的价", from: ["R1"], todos: [ask("柳姐", "问柳姐两段怎么报", "R1", "R3")] };
    const list = (...rounds: object[][]) => listed(facts, { 检查: "答应了要做", 设备: "答应了要做" }, rounds, [], { 检查: "原来" });

    const fixed = await list([mixed], [{ ...mixed, from: ["R2"] }, apart]);
    expect(fixed.asked[1]).toMatch(/“检查的价”还没有照现在的情况问过价：原来问的是“只做东段怎么算，要问柳姐”[^\n]*先写一条去问柳姐/);
    expect(fixed.todos.map(t => t.key)).toEqual(["设备的价|询问|管价的同事", "检查的价|询问|柳姐"]);
    const stubborn = await list([mixed]);
    expect(stubborn.todos.at(-1)).toMatchObject({ key: "检查的价|询问|柳姐", state: "要做", factIds: ["检查", "原来"] });
    expect(stubborn.jobs.at(-1)).toMatchObject({ to: "柳姐", kind: "消息" });
    const dropped = await list([{ ...mixed, from: ["R2"], todos: [ask("管价的同事", "问管价的同事设备怎么报", "R2")] }, { what: "检查的价", from: ["R1"], skip: "周工说先不做了", todos: [] }]);
    expect([dropped.asked.length, dropped.todos.length]).toEqual([1, 1]);
  });

  test("一条待办把几十条记录全写成依据：只留前面的十二条", async () => {
    const facts = Array.from({ length: 30 }, (_, i) => alone({ id: `事${i}`, subject: `事${i}`, statement: `第 ${i} 样东西` }));
    const { todos } = await listed(facts, { 事0: "答应了要做" }, [[{ what: "东西", from: ["R1"], todos: [{ action: "发送", to: "周工", title: "发东西给周工", state: "要做", why: "", facts: facts.map((_, i) => `R${i + 1}`) }] }]]);
    expect(todos[0]!.factIds).toEqual(facts.slice(0, 12).map(f => f.id));
  });

  test("做几处改了、价要重新问的：给模型标明原来问的是哪条，免得它照抄旧的问题", async () => {
    const fact = (id: string, topic: Fact["topic"], statement: string, more: Partial<Fact> = {}): Fact => ({
      id, projectId: "p", topic, subject: id, statement, status: "有效", rule: false, who: "林可", time: "2026-01-05T09:00:00+08:00",
      quotes: [{ materialId: "m", text: statement }], audience: [], replacedBy: null, reason: null, confirmedByUser: false, ...more,
    });
    const gate = fakeGate({ replies: { 列待办: { headline: "", matters: [] } } });
    const input = { runId: "1", visitorId: "v", projectId: "p", now: "2026-01-05T10:00:00+08:00", projects: [], materials: [], product: "", previous: { facts: [], todos: [], drafts: [] }, people: [], habits: [], pretendPrimaryDown: false } satisfies PipelineInput;
    const facts = [fact("做几段", "范围", "西段也一起做"), fact("检查的价", "价格", "只做东段怎么算还没定，要问孔工", { status: "已过时", replacedBy: "做几段", audience: ["孔工"] })];
    const material = { id: "m", projectId: "p", kind: "note", title: "便签", time: "2026-01-05T09:00:00+08:00", text: "" } as Material;
    await planTodos(openRun(input, memoryHooks(), gate), [material], { facts, follow: { 做几段: "没问清" }, requote: { 做几段: "检查的价" } }, new Roster(["孔工"]));
    expect(gate.requests[0]!.user).toMatch(/# 要跟进的\nR1\. .*西段也一起做.*【要跟进：没问清，还没照这个问过价，原来问的是 R2，要重新去问孔工】\n[\s\S]*# 不能再用的说法\nR2\. .*只做东段/);
  });

  test("要哪种还在等他回，就先去问公司里的人多少钱：问早了，请它改成等着；不改就由代码改", async () => {
    const early = (m: Matter): Todo => ({ ...m.todos[0]!, action: "询问", to: "闫姐", title: "问闫姐机器怎么报", state: "要做", waitingFor: undefined, facts: m.from, write: [{ to: "闫姐", kind: "消息", about: "问机器的价" }] });
    const fixed = await planWith("机器报价", (m, round) => (round > 1 ? {} : { todos: [early(m), m.todos[1]!] }));
    expect(fixed.asked).toHaveLength(2);
    expect(fixed.asked[1]!.user).toMatch(/“问闫姐机器怎么报”问早了：依据里的“[^”]+”还在等贺旭答复/);
    expect(keys(fixed.result)).toEqual(keys((await ready()).first));
    const stubborn = await planWith("机器报价", m => ({ todos: [early(m), m.todos[1]!] }));
    expect(todo(stubborn.result, "机器报价|询问|闫姐")).toMatchObject({ state: "在等", waitingFor: "贺旭", draftId: null });
    // 问的就是要等的那个人，不算早
    const himself = await planWith("机器报价", m => ({ todos: [{ ...early(m), to: "贺旭", title: "问贺旭要不要加配件，加了才好报价" }, m.todos[1]!] }));
    expect(himself.asked).toHaveLength(1);
  });

  test("一直列得很好，就只问一次", async () => expect((await planWith("样例页", () => ({}))).asked).toHaveLength(1));
});

describe("小毛病由代码直接改", () => {
  test("做好了再发是一条，不另外列“准备”；还没去问，不列“等回复”", async () => {
    // 要写的那一页有时写在"准备"里，不能跟着丢
    const page = await planWith("样例页", m => {
      const [message, sheet] = m.todos[0]!.write as object[];
      return { todos: [{ ...m.todos[0]!, action: "准备", to: undefined, title: "做一页样例", write: [sheet] }, { ...m.todos[0]!, write: [message] }] };
    });
    expect(page.asked).toHaveLength(1);
    expect(keys(page.result).filter(k => k.startsWith("样例页"))).toEqual([SEND]);
    expect(pageFor(page.result)).toMatchObject({ to: "袁工", via: "贺旭", status: "可以用" });
    // 正在准备、又答应了哪天给的，写成了"在等"也不停下来
    const held = await planWith("样例页", m => ({ todos: [{ ...m.todos[0]!, action: "准备", to: undefined, due: undefined, title: "做一页样例" }, { ...m.todos[0]!, state: "在等", waitingFor: undefined, after: ["点照片跳到视频"], write: [] }] }));
    expect(keys(held.result).filter(k => k.startsWith("样例页"))).toEqual([SEND]);
    expect(todo(held.result, SEND)).toMatchObject({ state: "要做", waitingFor: null, after: [], due: "2026-12-21T17:00:00+08:00" });
    expect(pageFor(held.result)).toMatchObject({ to: "袁工", via: "贺旭", status: "可以用" });
    // 只列了"准备"，可是写好了要给谁的，就是发给他
    const only = await planWith("样例页", m => ({ todos: [{ ...m.todos[0]!, action: "准备", to: undefined, title: "做一页样例" }] }));
    expect(todo(only.result, SEND)).toMatchObject({ to: "贺旭", title: "发样例页给贺旭", state: "要做", draftId: only.result.drafts.find(d => d.to === "贺旭")!.id });
    const price = await planWith("拍桥的价格", m => ({ todos: [m.todos[0]!, { ...m.todos[0]!, action: "等回复", state: "在等", waitingFor: "闫姐", write: [] }] }));
    expect(keys(price.result).filter(k => k.startsWith("拍桥的价格"))).toEqual([ASK]);
  });

  test("要等别的事先有结果的，跟着一起等；甲等乙、乙又等甲，后面那条不等", async () => {
    const waits = await planWith("点照片跳到视频", m => ({ todos: [{ ...m.todos[0]!, after: ["拍桥的价格"] }] }));
    expect(todo(waits.result, "点照片跳到视频|询问|研发")).toMatchObject({ after: [ASK], state: "在等", waitingFor: "闫姐" });
    const loop = await planWith("拍桥的价格", m => ({ todos: [{ ...m.todos[0]!, after: ["机器报价"] }, { ...m.todos[0]!, to: "贺旭", after: ["拍桥的价格"] }] }));
    const after = new Map(loop.result.todos.map(t => [t.key, t.after ?? []]));
    const reaches = (from: string, to: string, seen: string[] = []): boolean => (after.get(from) ?? []).some(k => k === to || (!seen.includes(k) && reaches(k, to, [...seen, k])));
    expect([...after.keys()].filter(k => reaches(k, k))).toEqual([]);
  });

  test("答应了时间的，不停下来等别的事，该写的照样替她写好", async () => {
    const { result } = await planWith("样例页", m => ({ todos: [{ ...m.todos[0]!, after: ["拍桥的价格", "机器报价"] }] }));
    expect(todo(result, SEND)).toMatchObject({ state: "要做", after: [], due: "2026-12-21T17:00:00+08:00" });
    expect(pageFor(result)).toMatchObject({ to: "袁工", status: "可以用" });
  });

  test("两件事里写了几乎一样的一条，只留一条，两边的依据都在", async () => {
    const { result } = await planWith("点照片跳到视频", m => ({ todos: [...m.todos, { action: "等回复", to: "贺旭", title: "等贺旭回要不要加配件", state: "在等", waitingFor: "贺旭", why: "", facts: m.from }] }));
    expect(result.todos.filter(t => t.title.includes("加配件"))).toHaveLength(1);
    expect(todo(result, "机器报价|等回复|贺旭").factIds).toEqual(expect.arrayContaining(todo(result, "点照片跳到视频|询问|研发").factIds));
  });

  test("都在等他回话，一条的依据另一条里全有：是一回事，只留依据多的那条，跟着它等的照样等", async () => {
    const wait = (title: string, facts: string[]): Todo => ({ action: "等回复", to: "贺旭", title, state: "在等", waitingFor: "贺旭", why: "", facts });
    const { result } = await planWith("机器报价", m => ({ todos: [wait("等贺旭回话", m.from.slice(0, 1)), wait("等他答复配件和标准", m.from.slice(0, 2)), { ...m.todos[1]! }] }));
    expect(result.todos.filter(t => t.key.includes("等回复")).map(t => t.title)).toEqual(["等他答复配件和标准"]);
    expect(todo(result, QUOTE).after).toEqual(["机器报价|等回复|贺旭"]);
  });

  test("要跟人说的事，忘了写消息就补一条", async () => {
    const { result } = await planWith("拍桥的价格", m => ({ todos: [{ ...m.todos[0]!, write: [] }] }));
    expect(result.drafts.filter(d => d.to === "闫姐")).toMatchObject([{ kind: "消息", status: "可以用" }]);
  });

  test("依据他一条都看不到，要点也不能告诉他：不硬写一篇空话，请她自己写", async () => {
    const { result, requests } = await planWith("拍桥的价格", m => ({ todos: [{ ...m.todos[0]!, to: "许嘉禾", facts: m.from.slice(0, 1), title: "问许嘉禾 6.8 万还能不能用", write: [{ to: "许嘉禾", kind: "消息", about: "问他 6.8 万还能不能用" }] }] }));
    expect(requests.filter(q => /^收件人：许嘉禾/m.test(q.user))).toEqual([]);
    expect(result.drafts.find(d => d.to === "许嘉禾")).toMatchObject({ body: "", status: "要林可看", problems: ["这件事的记录，没有一条能告诉他，请你自己写一下"] });
  });

  test("列待办的看得到全部记录：它写的要点带着收件人不该知道的，就不交给写稿的", async () => {
    const { requests } = await planWith("样例页", m => {
      const [message, page] = m.todos[0]!.write as object[];
      return { todos: [{ ...m.todos[0]!, write: [message, { ...page, about: "告诉他 6.8 万不算了，只拍一座要重新报" }] }] };
    });
    const forOwner = requests.filter(q => q.step === "写稿" && /^收件人：袁工/m.test(q.user));
    expect(forOwner.length).toBeGreaterThan(0);
    expect(forOwner.filter(q => /6\.8|重新报/.test(q.user))).toEqual([]);
    expect(forOwner[0]!.user).toContain("这次要办的事：发送“样例页”。");
  });
});
