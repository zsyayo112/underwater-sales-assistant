// 合并，和合并之后的两道检查：一条一条问"还算不算"、通看一遍。例子都是编的。
import { describe, expect, test } from "vitest";
import type { Fact, Material } from "../shared/types";
import { fakeGate, type FakeOptions } from "./fake";
import { OWNER, Roster } from "./names";
import type { Replies } from "./nodes/collect";
import { crossCheck, type Entry, type Merged, mergeGroup } from "./nodes/merge";
import type { Follow } from "./prompts";
import { openRun } from "./run";
import { unique } from "./text";
import { memoryHooks } from "./try";

const day = (n: number) => `2026-01-0${n}T09:00:00+08:00`;
const fact = (id: string, statement: string, more: Partial<Fact> = {}): Fact => ({
  id, projectId: "p", topic: "其他", subject: `事情 ${id}`, statement, status: "有效", rule: false, who: "周工", time: day(5),
  quotes: [{ materialId: `m${id}`, text: statement }], audience: [], replacedBy: null, reason: null, confirmedByUser: false, ...more,
});
const roster = new Roster(["周工", "孔工"]);

/** before 是上次的记录；上次读过的材料默认都还在，gone 写哪一份去掉了 */
function open(replies: FakeOptions["replies"], before: Fact[] = [], gone?: string, hooks = memoryHooks()) {
  const gate = fakeGate({ replies });
  const materials = unique(before.flatMap(f => f.quotes.map(q => q.materialId))).filter(id => id !== gone).map(id => ({ id, projectId: "p", removed: false }) as Material);
  const input = { runId: "1", visitorId: "v", projectId: "p", now: day(9), projects: [], materials, product: "", previous: { facts: before, todos: [], drafts: [] }, people: [], habits: [], pretendPrimaryDown: false };
  return { gate, run: openRun(input, hooks, gate) };
}

async function check(facts: Fact[], follow: Merged["follow"], replies: FakeOptions["replies"], before?: Fact[], gone?: string, asked?: Replies) {
  const { gate, run } = open(replies, before, gone);
  const after = await crossCheck(run, [{ facts, follow }], roster, asked);
  return { asked: gate.requests.filter(q => q.step === "还算不算"), find: (id: string) => after.facts.find(f => f.id === id), follow: after.follow, pending: after.asked, requote: after.requote };
}

/** 通看时，模型说第 no 条因为第 because 条有问题 */
const spot = (no: number, because: number, as: string) => ({ 通看: { problems: [{ no, because, as, reason: "情况变了" }] } });
const YES = { 还算不算: { yes: true, because: 1, reason: "情况变了" } };

describe("还算不算", () => {
  const price = fact("价", "两段一起 3.5 万元", { topic: "价格", time: day(3) });
  const scope = fact("段", "先只做东段", { topic: "范围" });
  const promise = fact("寄", "周四前把样品寄给周工");
  const sent = (time: string) => fact("到", "周工说样品收到了", { time });

  test("金额一条一条单独问，带上可能有关系的几条，没写数的“上回那个不算了”也要带上；不能用了就写明被哪条取代、为什么", async () => {
    const { asked, find } = await check([price, scope, fact("新", "电话里那个数不算了", { topic: "价格" }), fact("别", "仓库在三楼")], {}, YES);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.user).toMatch(/3\.5 万元[\s\S]*先只做东段/);
    expect(asked[0]!.user).toContain("电话里那个数不算了");
    expect(asked[0]!.user).not.toContain("仓库在三楼");
    expect(find("价")).toMatchObject({ status: "已过时", replacedBy: "段", reason: "情况变了" });
  });

  test("还没有答案的问题，要先写清两边说的各是哪样东西再答；别的几种不用", async () => {
    const how = async (kind: Follow) => (await check([fact("甲", "周工还没说要几台设备"), fact("乙", "周工说检查要重新算价", { time: day(6) })], { 甲: kind }, YES)).asked[0]!.system;
    expect(await how("没问清")).toMatch(/- thing：[\s\S]*- other：[\s\S]*- yes：/);
    expect(await how("在等别人")).not.toContain("- thing：");
  });

  test("在等的，后来的几条按时间先后给模型看，不按像不像排", async () => {
    // 后来的那条字面上更像，不按时间排，它就到前面去了
    const later = [fact("丙", "周工说设备要两台，问了再单独报", { time: day(7) }), fact("乙", "周工问到了", { time: day(6) })];
    const { asked } = await check([fact("甲", "周工说问了设备再回", { time: day(4) }), ...later], { 甲: "在等别人" }, YES);
    expect(asked[0]!.user).toMatch(/周工问到了[\s\S]*设备要两台/);
  });

  test("说还在等，凭的是一句自己也过时了的话：拿掉那句，再问一次", async () => {
    const facts = [fact("给", "清单中午给周工", { time: day(2) }), fact("催", "清单还没收到，要催周工", { time: day(3) }), fact("到", "周工把清单发来了", { time: day(4) })];
    const find = (user: string, words: string) => Number(new RegExp(`^(\\d+)\\. .*${words}`, "m").exec(user)?.[1]) || null;
    const { asked, find: now, follow } = await check(facts, { 给: "在等别人", 催: "在等别人" }, { 还算不算: ({ user }) => {
      const missing = find(user, "还没收到");
      return missing ? { yes: false, because: missing, reason: "还没收到" } : { yes: true, because: find(user, "发来了"), reason: "他发来了" };
    } });
    expect(asked).toHaveLength(3);
    expect(["给", "催"].map(id => now(id))).toEqual(Array(2).fill(expect.objectContaining({ status: "已过时", replacedBy: "到", reason: "他发来了" })));
    expect(follow).toEqual({});
  });

  test("结论里没写是谁说的，也看得出后来是同一个人又说了一句", async () => {
    const { asked } = await check([fact("甲", "设备要几台还没定", { time: day(3) }), fact("乙", "两台，加长的那种", { time: day(4) }), fact("丙", "午饭去二楼吃", { time: day(4), who: "孔工" })], { 甲: "在等别人" }, YES);
    expect(asked[0]!.user).toContain("加长的那种");
    expect(asked[0]!.user).not.toContain("午饭");
  });

  test("她在录音里问的，对方接着就答了：两条时间一样，也认得出是答案；对方早说的、问的不是她的，都不算", async () => {
    const said = (id: string, who: string, statement: string, subject: string): Fact => fact(id, statement, { who, subject, quotes: [{ materialId: "录音", text: statement }] });
    const [ask, reply] = [said("问", OWNER, "清单发到哪里还没定", "清单发到哪"), said("答", "周工", "发到上回那个群", "清单发到哪")];
    const talk = async (...facts: Fact[]) => {
      const { gate, run } = open(YES);
      run.materials.push({ id: "录音", projectId: "p", kind: "recording", text: facts.map(f => f.statement).join("\n") } as Material);
      const after = await crossCheck(run, [{ facts, follow: { 问: "没问清" } }], roster);
      return [gate.requests.filter(q => q.step === "还算不算").length, after.facts.find(f => f.id === "问")!.replacedBy, Object.keys(after.follow)];
    };
    expect(await talk(ask, reply)).toEqual([1, "答", []]);
    expect(await talk(reply, ask)).toEqual([0, null, ["问"]]);
    expect(await talk({ ...ask, who: "孔工" }, reply)).toEqual([0, null, ["问"]]);
  });

  test("便签上记着的问题，后来真拿去问了人、正在等他回：单独看一眼是不是同一个问题，是就记下在等哪条", async () => {
    const note = fact("记", "要问清楚清单发到哪个群", { who: OWNER, time: day(3) });
    const pending = async (statement: string, time: string, same = true) => {
      const later = fact("等", statement, { who: OWNER, time });
      const { asked, pending } = await check([note, later], { 记: "没问清", 等: "在等别人" }, { 还算不算: q => ({ yes: q.user.includes("拿去问了人") && same, because: 1, reason: "问的是一回事" }) });
      return [asked.filter(q => q.user.includes("拿去问了人")).length, pending];
    };
    expect(await pending("问周工清单发到哪个群", day(5))).toEqual([1, { 记: "等" }]);
    expect(await pending("问周工清单发到哪个群", day(5), false)).toEqual([1, {}]);
    // 比便签还早的、说的是别的事的，用不着看
    expect(await pending("问周工清单发到哪个群", day(2))).toEqual([0, {}]);
    expect(await pending("午饭订几份", day(5))).toEqual([0, {}]);
  });

  test("通看时提出来的，单独核对过才算；说是一个意思、其实还多说了内容的，不并掉", async () => {
    const other = fact("甲", "周工不打算买");
    const say = (as: string, verdict?: string) => ({ ...spot(1, 2, as), ...(verdict && { 再核对: { why: "", verdict } }) });
    const status = async (replies: FakeOptions["replies"]) => (await check([other, scope], {}, replies)).find("甲")?.status;
    expect(await status(say("不能用"))).toBe("已过时");
    expect(await status(say("不能用", "都算数"))).toBe("有效");
    expect(await status(say("重复"))).toBeUndefined();
    expect(await status(say("重复", "对不上"))).toBe("有效");
  });

  test("没办完的事：后来办完了就不用再跟进", async () => {
    const { find, follow } = await check([promise, sent(day(6))], { 寄: "答应了要做" }, YES);
    expect(find("寄")).toMatchObject({ status: "已过时", replacedBy: "到" });
    expect(follow).toEqual({});
  });

  test("没办完的事和规矩，早说的话取消不了；单独问过说还没完，通看的也不算", async () => {
    const early = await check([promise, sent(day(4))], { 寄: "答应了要做" }, spot(1, 2, "不能用"));
    expect([early.find("寄")!.status, early.follow]).toEqual(["有效", { 寄: "答应了要做" }]);
    const rule = fact("规", "先别写单位名", { rule: true });
    expect((await check([rule, sent(day(5))], {}, spot(1, 2, "不能用"))).find("规")!.status).toBe("有效");
    expect((await check([rule, sent(day(6))], {}, spot(1, 2, "不能用"))).find("规")!.status).toBe("已过时");
    expect((await check([promise, sent(day(6))], { 寄: "答应了要做" }, spot(1, 2, "不能用"))).find("寄")!.status).toBe("有效");
  });
});

describe("问价的时候只做一段，后来改成两段都做", () => {
  const east = fact("旧段", "先只做东段", { topic: "范围", time: day(2), status: "已过时", replacedBy: "新段" });
  const both = fact("新段", "周工说西段也一起做", { topic: "范围", time: day(6) });
  const ask = fact("问", "只做东段多少钱还没定，要问周工", { topic: "价格", time: day(3) });
  const facts = [east, both, ask];

  test("原来那样问算旧说法；价还是得问，改成跟新的那条", async () => {
    const { asked, find, follow, requote } = await check(facts, { 问: "没问清" }, YES);
    expect(asked[0]!.user).toMatch(/# 可能有关系的几条\n1\. [^\n]*西段也一起做[\s\S]*# 要回答的\n[^\n]*想问的是做哪几处的价/);
    expect(find("问")).toMatchObject({ status: "已过时", replacedBy: "新段", reason: "情况变了" });
    expect([follow, requote]).toEqual([{ 新段: "没问清" }, { 新段: "问" }]);
  });

  test("问的是另一样东西的价，照旧跟着；做几处没变的，不这样问", async () => {
    const other = await check(facts, { 问: "没问清" }, { 还算不算: { ...YES.还算不算, yes: false } });
    expect([other.find("问")!.status, other.follow, other.requote]).toEqual(["有效", { 问: "没问清" }, {}]);
    const { asked } = await check([both, ask], { 问: "没问清" }, YES);
    expect(asked[0]!.user).toMatch(/# 要回答的\n[^\n]*这一条里问的，现在能知道答案了，或者用不着问了吗/);
  });

  test("下次又加了材料：不照搬上次的判断，要重新看，这次加的可能就是答案", async () => {
    const last = [east, both, { ...ask, status: "已过时" as const, replacedBy: "新段", reason: "情况变了" }];
    const answer = fact("答", "周工说两段一起做的价算好了", { topic: "价格", time: day(7) });
    const byAnswer: FakeOptions["replies"] = { 还算不算: q => ({ yes: true, because: Number(/^(\d+)\. .*算好了/m.exec(q.user)?.[1]), reason: "算好了" }) };
    const { find, follow } = await check([...facts, answer], { 问: "没问清" }, byAnswer, last);
    expect(find("问")).toMatchObject({ status: "已过时", replacedBy: "答" });
    expect(follow).toEqual({});
  });
});

describe("问价的问题，后来对方只说了一句“重新算一个”", () => {
  const ask = fact("问", "只做东段怎么算还没定，要问周工", { topic: "价格", who: OWNER, time: day(3), audience: ["周工"] });
  const recount = (statement: string) => fact("重算", statement, { topic: "价格", who: "孔工", time: day(6) });
  const requoteOf = async (facts: Fact[], more: Merged["follow"] = { 重算: "答应了要做" }) => {
    const byRecount: FakeOptions["replies"] = { 还算不算: q => (/# 这一条\n[^\n]*要问周工/.test(q.user) ? { ...YES.还算不算, because: Number(/^(\d+)\. .*重新算/m.exec(q.user)?.[1]) } : { yes: false, because: null, reason: "" }) };
    const { find, requote } = await check([ask, ...facts], { 问: "没问清", ...more }, byRecount);
    expect(find("问")).toMatchObject({ status: "已过时", replacedBy: "重算" });
    return requote;
  };

  test("没有新的数，价就还是得问；带着的是早就说过的旧数，也一样", async () => {
    expect(await requoteOf([recount("现在做两段，怎么算要重新算一个")])).toEqual({ 重算: "问" });
    // 她自己记的，读的时候标成了"答应了要做"，也是要去问的价
    expect(await requoteOf([recount("现在做两段，怎么算要重新算一个")], { 问: "答应了要做", 重算: "答应了要做" })).toEqual({ 重算: "问" });
    expect(await requoteOf([fact("旧价", "两段一起 3.5 万元", { topic: "价格", time: day(2) }), recount("两段怎么算要重新算，3.5 万不算了")])).toEqual({ 重算: "问" });
  });

  test("读的时候没标成“要跟进”，也不能当成问到了：说话的不是要问的那个人，或者说的是还要去问他", async () => {
    expect(await requoteOf([recount("现在做两段，怎么算按两段重新算")], {})).toEqual({ 重算: "问" });
    expect(await requoteOf([recount("现在做两段，怎么算去问周工，要重新算")], {})).toEqual({ 重算: "问" });
    expect(await requoteOf([recount("现在做两段，怎么算还没算好，要重新算")], {})).toEqual({ 重算: "问" });
    // 要问的那个人自己回的话，没写数也算有着落了
    expect(await requoteOf([recount("现在做两段，周工说怎么算照老办法重新算就行")], {})).toEqual({});
    expect(await requoteOf([{ ...recount("现在做两段，怎么算照老办法重新算就行"), who: "周工" }], {})).toEqual({});
  });

  test("旧价为什么不能用，照最新的情况说；该问谁也写上", async () => {
    const before = { ...fact("旧价", "两段一起 3.5 万元", { topic: "价格", time: day(2) }), status: "已过时" as const, replacedBy: "问", reason: "按两段算的，现在只做东段" };
    const reasonAfter = async (...later: Fact[]) => {
      const byLast: FakeOptions["replies"] = { 还算不算: q => (/# 这一条\n[^\n]*要问周工/.test(q.user) && later.length ? { ...YES.还算不算 } : { yes: false, because: null, reason: "" }) };
      return (await check([before, ask, ...later], { 问: "没问清" }, byLast)).find("旧价")!.reason;
    };
    expect(await reasonAfter()).toBe("按两段算的，现在只做东段");
    expect(await reasonAfter(recount("现在做两段，怎么算按两段重新算。"))).toBe("现在做两段，怎么算按两段重新算，要重新问周工。");
    expect(await reasonAfter(recount("现在做两段，怎么算算好了，是 4 万"))).toBe("现在做两段，怎么算算好了，是 4 万。");
  });

  test("已经说了新的数、不用再跟进，或者要问的那个人后来给过价，就不用再问", async () => {
    expect(await requoteOf([recount("现在做两段，怎么算重新算好了，是 4 万")])).toEqual({});
    expect(await requoteOf([recount("现在做两段，怎么算重新算过了")], {})).toEqual({});
    expect(await requoteOf([recount("现在做两段，怎么算要重新算一个"), fact("给价", "两段一起 4 万", { topic: "价格", time: day(7) })])).toEqual({});
  });
});

describe("问过了，对方说回头答复", () => {
  const asked = fact("问", "问周工要几台、送到哪，他还没答", { who: "我", time: day(3) });
  const reply = fact("等", "周工说问了再回", { time: day(4) });
  const news = fact("到", "周工说要两台");
  const followed = (arrived: boolean, facts = [asked, reply, news]) => check(facts, { 等: "在等别人" }, { 还算不算: { ...YES.还算不算, yes: arrived } }, [], undefined, { 问: "等" });

  test("只看那句答复到了没有：没到，只跟那句答复；到了，问他的那一句也有着落了，两条都不用再跟", async () => {
    const waiting = await followed(false);
    expect(waiting).toMatchObject({ follow: { 等: "在等别人" }, pending: { 问: "等" } });
    expect(waiting.asked).toHaveLength(1);
    const { follow, pending, find } = await followed(true);
    expect([follow, pending]).toEqual([{}, {}]);
    expect(find("问")).toMatchObject({ status: "已过时", replacedBy: "到", reason: "情况变了" });
  });

  test("那句答复已经并到别处去了，问他的那一句就要接着跟", async () => {
    expect((await followed(false, [asked, news])).follow).toEqual({ 问: "没问清" });
  });
});

describe("上次判断过谁取代谁", () => {
  const both = fact("旧", "两段都做", { topic: "范围", time: day(2) });
  const east = fact("新", "先只做东段", { topic: "范围" });
  const before = [{ ...both, status: "已过时" as const, replacedBy: "新", reason: "后来说先做东段" }, east, fact("别", "仓库在三楼")];
  const statusOf = async (facts: Fact[], last = before, gone?: string) => (await check(facts, {}, {}, last, gone)).find("旧");

  test("两条都还在就照旧，多加几份材料也不会自己活过来", async () => {
    expect(await statusOf([both, east, fact("加", "周五开会")])).toMatchObject({ status: "已过时", replacedBy: "新", reason: "后来说先做东段" });
    // 东段那条后来也过时了，还是照旧
    expect(await statusOf([both, { ...east, status: "已过时", replacedBy: "加" }, fact("加", "先只做北段", { topic: "范围", time: day(6) })])).toMatchObject({ status: "已过时", replacedBy: "新" });
  });

  test("取代它的没有了、去掉过材料、她说取代它的那条不算，都从头判断", async () => {
    expect(await statusOf([both])).toMatchObject({ status: "有效" });
    expect(await statusOf([both, east], before, "m别")).toMatchObject({ status: "有效" });
    expect(await statusOf([both, { ...east, status: "已过时", confirmedByUser: true }])).toMatchObject({ status: "有效" });
  });

  test("去掉一份再恢复：材料和原来一样，就还照原来那次的判断来，结果一字不差", async () => {
    const hooks = memoryHooks();
    const again = async (last: Fact[]) => (await crossCheck(open({}, last, undefined, hooks).run, [{ facts: [both, east], follow: {} }], roster)).facts;
    const first = await again(before);
    expect(first.find(f => f.id === "旧")!.status).toBe("已过时");
    // 去掉的那次从头判断，两条都算数。恢复的时候，"上次"就变成了这一次
    expect(await again([both, east])).toEqual(first);
  });

  test("这次反过来是它取代了那条，听这次的", async () => {
    expect(await statusOf([both, { ...east, status: "已过时", replacedBy: "旧" }])).toMatchObject({ status: "有效" });
  });
});

test("通看时甲并进乙、乙又并进丙：原来写着“被甲取代”的，改成被丙取代", async () => {
  const old = fact("旧", "以前的说法", { status: "已过时", replacedBy: "甲", reason: "改了" });
  const same = (no: number, because: number) => ({ no, because, as: "重复", reason: "一个意思" });
  const { find } = await check([old, fact("甲", "样品周四到"), fact("乙", "样品周四能到"), fact("丙", "周四样品到")], {}, { 通看: { problems: [same(1, 2), same(2, 3)] } });
  expect([find("甲"), find("乙")]).toEqual([undefined, undefined]);
  expect(find("旧")!.replacedBy).toBe("丙");
  expect(find("丙")!.quotes).toHaveLength(3);
});

describe("合并", () => {
  const entries = (...facts: Fact[]): Entry[] => facts.map((f, i) => ({ fact: f, line: i, follow: null }));
  const item = (no: number, as: string, name?: string) => ({ no, as, name, reason: null });

  test("一组里两条都标“现在”，请它改一次；还多说了内容的单独留着，不丢", async () => {
    let round = 0;
    const { gate, run } = open({ 合并: () => ({ groups: [{ subject: "样品", items: [item(1, "现在"), item(2, ++round === 1 ? "现在" : "补充")] }] }) });
    const { facts } = await mergeGroup(run, entries(fact("1", "样品周四到"), fact("2", "样品要两份")), roster);
    expect(gate.requests).toHaveLength(2);
    expect(gate.requests[1]!.user).toContain("只能留一条");
    expect(facts.map(f => [f.status, f.statement])).toEqual([["有效", "样品要两份"], ["有效", "样品周四到"]]);
  });

  test("后说的标成了“旧说法”：先说的取代不了它，两条都留着，后面再看原来那条还算不算；先说的照样算旧的", async () => {
    const [first, last] = [fact("1", "周一给周工一页样品", { time: day(3) }), fact("2", "周工说样品那一页不用给了", { time: day(4) })];
    const settled = async (now: number) => {
      const { run } = open({ 合并: () => ({ groups: [{ subject: "样品", items: [item(1, now === 1 ? "现在" : "旧说法"), item(2, now === 2 ? "现在" : "旧说法")] }] }) });
      return Object.fromEntries((await mergeGroup(run, entries(first, last), roster)).facts.map(f => [f.id, f.status]));
    };
    expect(await settled(1)).toEqual({ 1: "有效", 2: "有效" });
    expect(await settled(2)).toEqual({ 1: "已过时", 2: "有效" });
  });

  test("“算好了”和“可以报给他”：模型说是一个意思也不并掉，不然看不出答应了去办什么；都是要办的才并", async () => {
    const both = async (follow: Follow | null) => {
      const { run } = open({ 合并: { groups: [{ subject: "样品的价", items: [item(1, "现在"), item(2, "同样")] }] } });
      const [price, permit] = entries(fact("1", "样品 300 元一份"), fact("2", "可以报给孔工"));
      const merged = await mergeGroup(run, [{ ...price!, follow }, { ...permit!, follow: "答应了要做" }], roster);
      return [merged.facts.map(f => f.statement).sort(), merged.follow];
    };
    expect(await both(null)).toEqual([["可以报给孔工", "样品 300 元一份"].sort(), { 2: "答应了要做" }]);
    expect(await both("答应了要做")).toEqual([["样品 300 元一份"], { 1: "答应了要做" }]);
  });

  test("听不出是谁说的，又比现在的说法晚：可能真有变化，请她看，不能悄悄算成旧的；早说的才算旧的", async () => {
    const unsure = (time: string) => fact("2", "两段一起做", { status: "待确认", reason: "听不出是谁说的，请你确认", who: null, time });
    const judge = async (...list: Fact[]) => {
      const { run } = open({ 合并: q => ({ groups: [{ subject: "做几段", items: q.user.split("\n").filter(l => /^\d\. /.test(l)).map((l, i) => item(i + 1, l.includes("东段") ? "现在" : "旧说法")) }] }) });
      return (await mergeGroup(run, entries(...list), roster)).facts.find(f => f.id === "2");
    };
    const now = fact("1", "先只做东段");
    expect(await judge(now, unsure(day(6)))).toMatchObject({ status: "待确认", reason: "听不出是谁说的，请你确认" });
    expect(await judge(unsure(day(4)), now)).toMatchObject({ status: "已过时", replacedBy: "1" });
  });

  test("最新的那句听不出是谁说的：先听最晚的、听得出是谁的那句，更早的老话不能跟着活过来", async () => {
    const [both, east, heard] = [fact("1", "两段都做", { time: day(2) }), fact("2", "先只做东段", { time: day(4) }), fact("3", "路上听说的", { time: day(6), status: "待确认", reason: "听不出是谁说的，请你确认", who: null })];
    const judge = async (older: string, sure: string) => {
      const { run } = open({ 合并: { groups: [{ subject: "做几段", items: [item(1, older), item(2, sure), item(3, "现在")] }] } });
      return (await mergeGroup(run, entries(both, east, heard), roster)).facts.map(f => [f.id, f.status, f.replacedBy]).sort();
    };
    // 他说两段都做，和老话一个意思
    expect(await judge("同样", "旧说法")).toEqual([["1", "已过时", "2"], ["2", "有效", null], ["3", "待确认", null]]);
    // 他说只做东段，和现在的一个意思，并进去就行
    expect(await judge("旧说法", "同样")).toEqual([["1", "已过时", "2"], ["2", "有效", null]]);
  });

  test("给这件事起的名字，不能带出一个价，也不能带出他不能看的那几条里的事", async () => {
    const seen = fact("1", "先只做东段", { subject: "做几段", audience: ["孔工"] });
    const secret = fact("2", "西段给老冯做，3.5 万元", { subject: "西段", audience: [], time: day(3) });
    const nameOf = async (subject: string) => {
      const { run } = open({ 合并: { groups: [{ subject, items: [item(1, "现在"), item(2, "旧说法")] }] } });
      return (await mergeGroup(run, entries(seen, secret), roster)).facts.find(f => f.id === "1")!.subject;
    };
    expect(await nameOf("做几段堤")).toBe("做几段堤");
    expect(await nameOf("三万五那件事")).toBe("做几段");
    expect(await nameOf("老冯那段")).toBe("做几段");
  });

  test("一组里多说了一面的，用它自己的小标题；带出别人才能看的，就用回原来的名字", async () => {
    const [main, more] = [fact("1", "样品周四到", { subject: "样品" }), fact("2", "样品要两份", { subject: "样品", audience: ["孔工"] })];
    const secret = fact("3", "样品是找老冯借的", { subject: "样品", time: day(3) });
    const names = async (name: string) => {
      const { run } = open({ 合并: { groups: [{ subject: "样品哪天到", items: [item(3, "现在"), item(2, "补充", name), item(1, "旧说法")] }] } });
      return (await mergeGroup(run, entries(secret, more, main), roster)).facts.find(f => f.id === "2")!.subject;
    };
    expect(await names("样品要几份")).toBe("样品要几份");
    expect(await names("找老冯要几份")).toBe("样品");
  });
  test("整组的名字带出了别人才能看的，换成原来的名字；多说的那条接着新名字起，两条不会重名", async () => {
    const secret = fact("1", "老冯那边想两段一起看", { subject: "老冯要看几段" });
    const [main, more] = [fact("2", "先看东段", { subject: "先看哪段", audience: ["孔工"], time: day(3) }), fact("3", "两段一趟看完也行", { subject: "先看哪段", audience: ["孔工"], time: day(4) })];
    const { run } = open({ 合并: { groups: [{ subject: "老冯要看几段", items: [item(1, "旧说法"), item(2, "现在"), item(3, "补充", "老冯要看几段是否一趟看完")] }] } });
    const { facts } = await mergeGroup(run, entries(secret, main, more), roster);
    expect(["2", "3"].map(id => facts.find(f => f.id === id)!.subject)).toEqual(["先看哪段", "先看哪段，是否一趟看完"]);
  });

  test("拿类别当小标题、把不相干的几件事堆在一起的，拆开各算各的，不会有一条变成“还没定”", async () => {
    const { run } = open({ 合并: { groups: [{ subject: "不能做", items: [item(1, "现在"), item(2, "现在")] }] } });
    const rules = [fact("1", "先别写单位名", { subject: "单位名" }), fact("2", "不写安全评估", { subject: "安全评估" })].map(f => ({ ...f, topic: "不能做" as const, rule: true }));
    expect((await mergeGroup(run, entries(...rules), roster)).facts.map(f => [f.subject, f.status])).toEqual([["单位名", "有效"], ["安全评估", "有效"]]);
    const alone = open({ 合并: { groups: [{ subject: "不能做", items: [item(2, "现在"), item(1, "旧说法")] }] } });
    expect((await mergeGroup(alone.run, entries(...rules), roster)).facts.map(f => f.subject)).toEqual(["安全评估", "安全评估"]);
  });

  test("还是重名的，写上是谁说的、哪天说的，不写看不懂的编号", async () => {
    const same = [fact("1", "机器单独报", { subject: "机器" }), fact("2", "机器要一台", { subject: "机器", time: day(6) }), fact("3", "机器在仓库", { subject: "机器", who: "孔工", time: day(7) }), fact("4", "机器要保养", { subject: "机器", time: day(8) }), fact("5", "机器下周二到", { subject: "机器", topic: "时间" })];
    const { find } = await check(same, {}, {});
    expect(same.map(f => find(f.id)!.subject)).toEqual(["机器", "机器（周工说的）", "机器（孔工说的）", "机器（1/8 周四 09:00）", "机器的时间"]);
  });
});
