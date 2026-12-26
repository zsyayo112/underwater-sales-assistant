// 录音里认不出来的人、听错的字，拿别的材料来对。例子都是编的。
import { describe, expect, test } from "vitest";
import type { FakeOptions } from "./fake";
import { OWNER, Roster } from "./names";
import { bench, note, steps } from "./testing/bench";

const RECORDING = note("录音", "[00:01] 1号　我是周明远，今天先看东段\n[00:20] 2号　样品下周三我自己带过去给你们\n[00:40] 1号　好，城溪那边就这样定了", { kind: "recording", title: "现场录音", by: null });
const CHAT = note("聊天", "09:15　周明远\n孔工下周三自己带样品过来，你们等他就行\n09:16　周明远\n澄溪那边先做东段", { kind: "chat", title: "微信：周明远", by: "周明远" });
const speakers = { speakers: [{ label: "1号", name: "周明远", quote: "我是周明远" }, { label: "2号", name: null, quote: null }] };

async function read(replies: FakeOptions["replies"]) {
  const b = bench({ replies: { 认人: speakers, ...replies } }, { materials: [RECORDING] });
  const alone = await b.run();
  const both = await b.run({ materials: [RECORDING, CHAT] });
  const said = (r: typeof both, words: string) => r.facts.find(f => f.quotes.some(q => q.materialId === "录音" && q.text.includes(words)))!;
  return { alone, both, said, asked: steps(b.gate.requests) };
}

describe("录音里认不出来的人", () => {
  const pair = (known: string) => ({ 对号: { pairs: [{ label: "2号", name: "孔工", thing: "样品", known, said: "样品下周三我自己带过去给你们", same: true }] } });

  test("别的材料里说到同一样东西，就知道是谁；录音不用重读", async () => {
    const { alone, both, said, asked } = await read(pair("孔工下周三自己带样品过来"));
    expect(said(alone, "自己带过去")).toMatchObject({ who: null, status: "待确认" });
    expect(said(both, "自己带过去")).toMatchObject({ who: "孔工", status: "有效" });
    expect(asked).toMatchObject({ 读材料: 1 });
    expect(asked).not.toHaveProperty("认人");
  });

  test("模型抄的原话在材料里找不到，就不算", async () => {
    const { both, said } = await read(pair("孔工说样品他会带"));
    expect(said(both, "自己带过去")).toMatchObject({ who: null, status: "待确认" });
  });
});

test("录音听错的名字：别的材料里有人打字写过对的，说法里才换，原话不动；差在方位上的是两样东西，不换", async () => {
  const { both, said } = await read({ 听错的字: { names: [{ heard: "城溪", written: "澄溪" }, { heard: "东段", written: "西段" }, { heard: "样品", written: "样本" }] } });
  const wrong = said(both, "就这样定了");
  expect(wrong.statement).toContain("澄溪");
  expect(wrong.quotes[0]!.text).toContain("城溪");
  expect(said(both, "今天先看").statement).toContain("东段");
  expect(said(both, "自己带过去").statement).toContain("样品");
});

test("录音里的编号和“不明”不是人名，不做成人物卡片", async () => {
  const recording = note("录音", "[00:01] 1号　我是周明远，今天先看东段\n[00:20] 2号　样品下周三我带过去\n[00:40] 不明　先这样", { kind: "recording", title: "现场录音", by: null });
  const people = [["周明远", "我是周明远"], ["2号", "[00:20] 2号"], ["不明", "[00:40] 不明"]].map(([name, quote]) => ({ name, org: null, role: null, quote }));
  const { run } = bench({ replies: { 认人: speakers, 读材料: { people, present: [], facts: [] } } }, { materials: [recording] });
  expect((await run()).people.map(p => p.name)).toEqual(["周明远"]);
});

describe("销售本人在不在录音里", () => {
  /** 1 号进门说"您好，某某"：像在喊别人，也可能是报自己的名字 */
  const hello = (next: string) => note("录音", `[00:01] 1号　您好，${OWNER}。样品我带来了\n[00:20] 2号　${next}\n[00:40] 1号　好，明天我列个清单发您`, { kind: "recording", title: "现场录音", by: null });
  const whoSaid = async (next: string) => {
    const { run } = bench({ replies: { 认人: { speakers: [{ label: "1号", name: OWNER, quote: `您好，${OWNER}` }, { label: "2号", name: null, quote: null }] } } }, { materials: [hello(next)] });
    return (await run()).facts.find(f => f.quotes.some(q => q.text.includes("列个清单")))?.who;
  };

  test("别人叫了她、她接着答，“您好，某某”就是在报自己的名字；没人叫过她，就还是认不出", async () => {
    expect(await whoSaid(`${OWNER.slice(0, 1)}工你看看，要哪些你写一下`)).toBe(OWNER);
    expect(await whoSaid("要哪些你写一下")).toBeNull();
  });
});

describe("叫法对到人", () => {
  test("“阿某”叫的是名字里的字：只有一个人对得上才算；“小某”叫的多半是姓，不这样猜", () => {
    const one = new Roster(["周明远", "孔立", "阿远", "小立"]);
    expect([one.nameOf("阿远"), one.nameOf("小立")]).toEqual(["周明远", "小立"]);
    expect(new Roster(["周明远", "孔远", "阿远"]).nameOf("阿远")).toBe("阿远");
  });

  test("群里、管理员、师弟、只有一个字的、微信头像，都不是具体的人，不做成卡片", async () => {
    const people = [["周明远", "周明远说发群李"], ["群李", "周明远说发群李"], ["管理员", "回头问管理员"], ["师弟", "怕师弟用错"], ["孔", "报价发孔"], ["小海马头像", "小海马头像就是她"]].map(([name, quote]) => ({ name, org: null, role: null, quote }));
    const { run } = bench({ replies: { 读材料: { people, present: [], facts: [] } } }, { materials: [note("便签", "周明远说发群李\n回头问管理员\n怕师弟用错\n报价发孔\n小海马头像就是她")] });
    expect((await run()).people.map(p => p.name)).toEqual(["周明远"]);
  });
});

test("一份材料切成几段读：每一段都带上后面几行，问在这段最后、答在下一段开头的，看得到答案", async () => {
  const talk = Array.from({ length: 80 }, (_, i) => `第 ${i + 1} 句，${"今天看的是东段，".repeat(4)}`).join("\n");
  const { gate, run } = bench({}, { materials: [note("长", talk)] });
  await run();
  const pieces = gate.requests.filter(q => q.step === "读材料").map(q => q.user);
  expect(pieces.length).toBeGreaterThan(1);
  const last = (text: string) => Number(/# 要读的内容\n([\s\S]*?)(?:\n\n|$)/.exec(text)![1]!.split("\n").at(-1)!.split("｜")[0]);
  const ordered = pieces.toSorted((a, b) => last(a) - last(b));
  for (const piece of ordered.slice(0, -1)) expect(piece).toContain(`# 后面几行（只用来看懂上下文）\n${last(piece) + 1}｜`);
  expect(ordered.at(-1)).not.toContain("后面几行");
});

test("她自己问了别人、还没人答的，不是“要回答”，是在等那个人", async () => {
  const chat = note("聊天", `10:00　${OWNER}\n孔工，样品有几种颜色？`, { kind: "chat", title: "微信：孔工", by: "孔工" });
  const asked = { topic: "资料", subject: "样品颜色", statement: "问孔工样品有几种颜色，还没答", rule: false, who: OWNER, quotes: [{ line: 2, text: "孔工，样品有几种颜色？" }], audience: [], secret: false, other: null, follow: "要回答", command: false };
  const { gate, run } = bench({ replies: { 读材料: { people: [], present: ["孔工"], facts: [asked] } } }, { materials: [chat] });
  await run();
  expect(gate.requests.find(q => q.step === "列待办")!.user).toMatch(/样品有几种颜色.*【要跟进：在等别人】/);
});
