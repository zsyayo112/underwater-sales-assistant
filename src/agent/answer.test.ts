// 回答提问、压缩对话、图片转文字。例子都是编的。
import { describe, expect, test } from "vitest";
import { type AnswerInput, type Caller, ModelsDownError } from "../shared/contracts";
import { type ChatTurn, type Fact, type Material, PRODUCT_ID, type RunLog } from "../shared/types";
import { answer, imageToText, summarize } from "./answer";
import { fakeGate, type FakeOptions, type FakeRequest, type Reply } from "./fake";
import { openLookup } from "./lookup";
import { FLASH, openGate, PRO } from "./model";
import { OWNER } from "./names";

const PRODUCT = "标准包有主机和线缆\n声呐要另外选配";
const chat: Material = {
  id: "m", projectId: "p", kind: "chat", title: "微信：周工", time: "2026-01-05T09:00:00+08:00", by: "周工", origin: "user", removed: false, version: 1, addedAt: "2026-01-05",
  text: "先检查东段，西段以后再说\n东段的价是两万一，周四前给\n上回说的三万五不算了",
};
const fact = (id: string, subject: string, statement: string, quote: string, more: Partial<Fact> = {}): Fact => ({
  id, projectId: "p", topic: "其他", subject, statement, status: "有效", rule: false, who: "周工", time: chat.time, quotes: [{ materialId: "m", text: quote }], audience: [], replacedBy: null, reason: null, confirmedByUser: false, ...more,
});
const facts = [
  fact("1", "检查几段", "先只检查东段", "先检查东段，西段以后再说"),
  fact("2", "东段的价", "东段报 2.1 万元", "东段的价是两万一", { topic: "价格" }),
  fact("3", "东段的价", "上回报的 3.5 万元", "上回说的三万五不算了", { topic: "价格", status: "已过时", replacedBy: "2", reason: "按两段算的，现在只做一段" }),
];
const lookup = openLookup({ facts, materials: [chat], product: PRODUCT }, [OWNER]);

const caller: Caller = { visitorId: "v", pretendPrimaryDown: false };
const turn = (role: string, text: string) => ({ id: text, projectId: "p", role: role as ChatTurn["role"], text, at: "2026-01-05", quotes: [], suggestMaterial: null });
const look = (tool: string, query: string) => ({ tool, args: { query } });
/** 查到的内容里，写着这几个字的那一条是几号 */
const labelOf = (q: FakeRequest, words: string) => new RegExp(`^([RYC]\\d+)\\..*${words}`, "m").exec(q.found.join("\n"))![1]!;

type Say = { text: string; facts?: string[]; quotes?: string[]; suggest?: string | null };
/** 先查一遍，再照着 say 说；带着问题重问时没有工具，也走 say */
const says = (query: string, say: (q: FakeRequest, round: number) => Say) => {
  let round = 0;
  return (q: FakeRequest): Reply => (q.tools.length && !q.found.length ? look("find_facts", query) : { facts: [], quotes: [], suggest: null, ...say(q, ++round) });
};
async function ask(question: string, 回答: NonNullable<FakeOptions["replies"]>["回答"], more: Partial<AnswerInput> = {}, fake: FakeOptions = {}) {
  const gate = fakeGate({ ...fake, replies: { 回答 } });
  const r = await answer({ question, now: "2026-01-05T10:00:00+08:00", lookup, recent: [], summary: null, ...more }, gate, caller);
  return { r, gate };
}

describe("回答", () => {
  test("先查再答；记录、材料原文、产品说明都能当出处，每句都一字不差", async () => {
    const { r, gate } = await ask("东段什么价，带声呐吗", q => (q.found.length
      ? { text: "东段 2.1 万元，声呐要另外选配。", facts: [labelOf(q, "2\\.1 万元")], quotes: ["Y1", labelOf(q, "声呐")], suggest: null }
      : [look("find_facts", "东段的价"), look("find_quotes", "西段"), look("find_product", "声呐")]));
    expect(gate.count).toBe(2);
    expect(r.text).toBe("东段 2.1 万元，声呐要另外选配。");
    expect(r.quotes.map(q => q.materialId)).toEqual(["m", PRODUCT_ID]);
    const source: Record<string, string> = { m: chat.text, [PRODUCT_ID]: PRODUCT };
    expect(r.quotes.filter(q => !source[q.materialId]!.includes(q.text))).toEqual([]);
  });

  test("同一份材料里，一句包着另一句，只放一句：长的一眼看得完就放长的，看不完就放短的", async () => {
    const cited = async (text: string) => (await ask("东段什么价",
      q => (q.found.length ? { text: "东段 2.1 万元。", facts: [labelOf(q, "2\\.1 万元")], quotes: ["Y1"], suggest: null } : [look("find_facts", "东段的价"), look("find_quotes", "周四前给")]),
      { lookup: openLookup({ facts, materials: [{ ...chat, text }], product: PRODUCT }, [OWNER]) })).r.quotes.map(q => q.text);
    expect(await cited("东段的价是两万一，周四前给")).toEqual(["东段的价是两万一，周四前给"]);
    expect(await cited(`${"先聊了聊天气，".repeat(9)}\n东段的价是两万一，周四前给`)).toEqual(["东段的价是两万一"]);
  });

  test("用到过时的说法，回答里却没说它过时：代码补一句，写明为什么", async () => {
    const both = fact("4", "检查几段", "两段都检查", "先检查东段，西段以后再说", { status: "已过时", replacedBy: "1", reason: "后来说先做东段" });
    const { r } = await ask("检查几段", says("两段都检查", q => ({ text: "两段都要检查。", facts: [labelOf(q, "两段都检查")] })), { lookup: openLookup({ facts: [...facts, both], materials: [chat], product: PRODUCT }, [OWNER]) });
    expect(r.text).toBe("两段都要检查。\n要注意：“两段都检查”已经不算数了，后来说先做东段。");
  });

  describe("旧价不能因为她刚说的一句新情况又活过来", () => {
    const askOld = (...texts: string[]) => ask("周工来电说两段一起做，那三万五又能用了吧", says("3.5 万元", (_, round) => ({ text: texts[round - 1] ?? texts.at(-1)!, facts: ["R1"], suggest: "周工来电说两段一起做" })));

    test.each([
      "3.5 万元还不能用，等周工重新算好就能报了。",
      "先别报三万五，去问周工。",
      "还不行。3.5 万元是上回两段的大概价，已经作废了。",
      "原来是 3.5 万元，现在要重新问周工。",
      "上回是按 3.5 万元报的，现在只做一段，得重新问周工。",
    ])("说清楚了不能用，照原样给她：%s", async text => {
      const { r, gate } = await askOld(text);
      expect([r.text, gate.count]).toEqual([text, 2]);
    });

    test.each([
      "能用。3.5 万元本来就是两段一起的价，重新算也是回到原来的口径。",
      "可以，就按 3.5 万元报。",
      "3.5 万元又能用了，不过差旅还没算。",
      "两段一起做的话，还是 3.5 万元。",
      "对，两段就是三万五。",
      "不用重新问，直接按三万五报就行。",
    ])("请它重写一次；还这么说，就照记录说不能用：%s", async text => {
      const fixed = await askOld(text, "还不能用，要等周工重新给价。");
      expect(fixed.r).toMatchObject({ text: "还不能用，要等周工重新给价。", suggestMaterial: "周工来电说两段一起做" });
      expect(fixed.gate.requests.at(-1)!.user).toContain("“三万五”已经不能用了：按两段算的，现在只做一段。");
      expect((await askOld(text)).r.text).toBe("三万五现在不能用。按两段算的，现在只做一段。\n你刚说的新情况，先记成材料，再重新整理一遍。");
    });

    test("后来又照同一个数报了价，就能用", async () => {
      const again = fact("5", "两段的价", "两段一起报 3.5 万元，含差旅", "上回说的三万五不算了", { topic: "价格" });
      const { r, gate } = await ask("三万五能用吗", says("3.5 万元", () => ({ text: "能用，两段一起就是 3.5 万元。", facts: ["R1"] })), { lookup: openLookup({ facts: [...facts, again], materials: [chat], product: PRODUCT }, [OWNER]) });
      expect([r.text.split("\n")[0], gate.count]).toEqual(["能用，两段一起就是 3.5 万元。", 2]);
    });
  });

  test("编出来的价：提醒一次，改好了就用改好的；还编就不说这个数", async () => {
    const fixed = await ask("西段什么价", says("西段", (_, round) => ({ text: round === 1 ? "大概一万四。" : "材料里没有西段的价。" })));
    expect(fixed.r.text).toBe("材料里没有西段的价。");
    expect(fixed.gate.requests.at(-1)!.user).toContain("“一万四”在查到的内容里找不到");
    const stubborn = await ask("西段什么价", says("西段", () => ({ text: "大概一万四。" })));
    expect(stubborn.r.text).toMatch(/没查到准确的说法/);
    expect(stubborn.r.text).not.toMatch(/万/);
  });

  test("聊天里以前说过的数、摘要里的数，都不能当依据；她这次问的数可以照着说", async () => {
    const copy = says("西段", () => ({ text: "西段是 9 万，材料里没有。" }));
    expect((await ask("西段呢", copy, { recent: [turn(OWNER, "西段多少"), turn("助手", "西段是 9 万")], summary: "聊过西段 9 万" })).r.text).not.toMatch(/9/);
    expect((await ask("西段是 9 万吗", copy)).r.text).toBe("西段是 9 万，材料里没有。");
  });

  test("周几写错了，请它改", async () => {
    const { r, gate } = await ask("哪天给", says("东段", (q, round) => ({ text: round === 1 ? "1/8（周五）前给。" : "1/8（周四）前给。", facts: q.tools.length ? [labelOf(q, "2\\.1 万元")] : ["R1"] })));
    expect(gate.requests.at(-1)!.user).toContain("2026-01-08 是周四，不是周五");
    expect(r.text).toBe("1/8（周四）前给。");
    // 提醒了还写错，由代码改对
    const stubborn = await ask("哪天给", says("东段", () => ({ text: "1/8（周五）前给。", facts: ["R1"] })));
    expect(stubborn.r.text).toBe("1/8（周四）前给。");
  });

  test("没写依据的要补上；编的编号不带出来；查不到就直说，不硬凑", async () => {
    const lazy = await ask("检查几段", says("检查几段", (_, round) => ({ text: "先只检查东段。", facts: round === 1 ? ["R99", "胡写"] : ["R1"] })));
    expect(lazy.gate.requests.at(-1)!.user).toContain("没有写依据的编号");
    expect(lazy.r.quotes).toEqual([{ materialId: "m", text: "先检查东段，西段以后再说" }]);
    const none = await ask("他生日哪天", says("生日", () => ({ text: "材料里没有。" })));
    expect([none.r.quotes, none.gate.count]).toEqual([[], 2]);
  });

  test("模型什么都没写，也不能给她一句空话", async () => {
    expect((await ask("东段什么价", says("东段", () => ({ text: "  " })))).r.text).toMatch(/没找到/);
  });

  test("一直要查，到 10 次就收走工具，用查到的答一次；还答不出来，才说没找到", async () => {
    const forever = (last: Reply) => ask("东段什么价", q => (q.tools.length ? look("find_facts", `东段的价，第 ${q.found.length} 次`) : last));
    const answered = await forever({ text: "东段 2.1 万元。", facts: ["R1", "R2"], quotes: [], suggest: null });
    expect(answered.gate.requests.filter(q => q.tools.length)).toHaveLength(11);
    expect(answered.gate.requests.at(-1)).toMatchObject({ tools: [], user: expect.stringMatching(/已经查到的[\s\S]*2\.1 万元[\s\S]*查满了次数/) });
    expect(answered.r.text).toContain("东段 2.1 万元");
    expect(answered.r.quotes.length).toBeGreaterThan(0);
    expect((await forever("我还要再查一下")).r).toEqual({ text: expect.stringContaining("还没找到准确的说法"), quotes: [], suggestMaterial: null });
  });

  test("最近几轮按先后原样带上，分得清谁说的；更早的只带摘要", async () => {
    let sent: { role: string; content: string }[] = [];
    const gate = openGate({ apiKey: "sk-test", send: async (_url, init) => {
      sent = (JSON.parse(String(init.body)) as { messages: typeof sent }).messages;
      const content = JSON.stringify({ text: "材料里没有。", facts: [], quotes: [], suggest: null });
      return Response.json({ choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }] });
    } });
    await answer({ question: "那后来呢", now: "2026-01-05", lookup, recent: [turn(OWNER, "东段定了吗"), turn("助手", "定了")], summary: "聊过样品怎么寄" }, gate, caller);
    expect(sent.map(m => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(sent.slice(1, 3).map(m => m.content)).toEqual(["东段定了吗", "定了"]);
    expect(sent[3]!.content).toMatch(/聊过样品怎么寄[\s\S]*问题：那后来呢/);
  });

  test("她说到新情况，建议记成材料；空的不算", async () => {
    const suggest = async (text: string | null) => (await ask("他说改到周四了", says("周四", () => ({ text: "材料里没有这件事。", suggest: text })))).r.suggestMaterial;
    expect(await suggest("周工来电，改到周四给")).toBe("周工来电，改到周四给");
    expect([await suggest(null), await suggest("  ")]).toEqual([null, null]);
  });

  test("请它重写的那一次，模型用不了：不报错，照记录说", async () => {
    const { r } = await ask("三万五还能用吗", q => (!q.tools.length ? { text: 0 } : q.found.length ? { text: "能用。", facts: ["R1"], quotes: [], suggest: null } : look("find_facts", "3.5 万元")));
    expect(r.text).toBe("三万五现在不能用。按两段算的，现在只做一段。");
  });

  test("主模型坏了换备用，照样能答；都坏了说模型用不了", async () => {
    const say = says("检查几段", () => ({ text: "先只检查东段。", facts: ["R1"] }));
    const { r, gate } = await ask("检查几段", say, {}, { down: "主模型" });
    expect([r.text, gate.requests.at(-1)!.model]).toEqual(["先只检查东段。", FLASH]);
    await expect(ask("检查几段", say, {}, { down: "两个都坏" })).rejects.toBeInstanceOf(ModelsDownError);
  });
});

describe("压缩对话", () => {
  test.each([
    ["聊了东段的报价，说是 2.1 万元，也就是 21000 元。", "聊了东段的报价"],
    ["定在 1 月 8 日周四下午五点前交样品，2026-01-09 开会。", "交样品"],
    ["问过两万一能不能打九折，她想下周三之前定。", "问过"],
  ])("金额和日期一律去掉，别的留着：%s", async (summary, kept) => {
    const text = await summarize([turn(OWNER, "在吗")], null, fakeGate({ replies: { 摘要: { summary } } }), caller);
    expect(text).toContain(kept);
    expect(text).not.toMatch(/[\d万折]|周[一二三四五六日]|[一二三四五六七八九十]点/);
  });

  test("“7 号墩”这种编号不是日期，要留着", async () => {
    const text = await summarize([turn(OWNER, "在吗")], null, fakeGate({ replies: { 摘要: { summary: "聊过 7 号墩先拍还是后拍。" } } }), caller);
    expect(text).toBe("聊过 7 号墩先拍还是后拍。");
  });

  test("以前的摘要和这几轮都交给模型", async () => {
    const gate = fakeGate();
    await summarize([turn(OWNER, "样品寄了吗"), turn("助手", "还没有")], "聊过东段", gate, caller);
    expect(gate.requests[0]!.user).toMatch(/聊过东段[\s\S]*样品寄了吗[\s\S]*助手：还没有/);
  });
});

describe("图片转文字", () => {
  const image = { mime: "image/png", base64: "aGVsbG8=" };

  test("图片真的发出去了，用的是能看图的模型", async () => {
    const bodies: string[] = [];
    const gate = openGate({ apiKey: "sk-test", send: async (_url, init) => {
      bodies.push(String(init.body));
      return Response.json({ choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: '{"text":"  周四前给 "}' } }] });
    } });
    expect(await imageToText(image, gate, caller)).toBe("周四前给");
    expect(bodies[0]).toContain(`data:image/png;base64,${image.base64}`);
    expect((JSON.parse(bodies[0]!) as { model: string }).model).toBe(FLASH);
  });

  test("另一个模型看不了图，所以试两次不行就说用不了，不换", async () => {
    const log: RunLog[] = [];
    const gate = fakeGate({ down: "两个都坏" });
    await expect(imageToText(image, gate, { ...caller, log: l => void log.push(l) })).rejects.toBeInstanceOf(ModelsDownError);
    expect(gate.requests.map(q => q.model)).toEqual([FLASH, FLASH]);
    expect(gate.requests.some(q => q.model === PRO)).toBe(false);
    expect(log.map(l => l.step)).toEqual(["转文字", "转文字"]);
  });
});
