// 录音里认不出来的人、听错的字，拿别的材料来对。例子都是编的。
import { describe, expect, test } from "vitest";
import type { FakeOptions } from "./fake";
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
