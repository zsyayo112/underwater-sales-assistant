// 回答提问、压缩对话、图片转文字。例子都是编的。
import { describe, expect, test, vi } from "vitest";
import { type AnswerInput, type AnswerProgress, ModelsDownError, StoppedError } from "../shared/contracts";
import { type ChatTurn, PRODUCT_ID, type RunLog, type Todo } from "../shared/types";
import { answer, imageToText, summarize } from "./answer";
import { fakeGate, type FakeRequest, type Reply } from "./fake";
import { FLASH, openGate, PRO } from "./model";
import { OWNER } from "./names";
import { ask, caller, chat, fact, facts, just, labelOf, look, lookupOf, PRODUCT, says } from "./testing/ask";

const lookup = lookupOf();
const turn = (role: string, text: string) => ({ id: text, projectId: "p", role: role as ChatTurn["role"], text, at: "2026-01-05", quotes: [], suggestMaterial: null });

/** 已经不算数的一条：原来说两段都检查 */
const bothParts = fact("4", "检查几段", "两段都检查", "先检查东段，西段以后再说", { status: "已过时", replacedBy: "1", reason: "后来说先做东段" });
/** 还没定的一条 */
const unsure = fact("5", "加不加声呐", "声呐要加一个", "东段的价是两万一", { status: "待确认", reason: "孔工说加，周工还没点头" });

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
      { lookup: lookupOf(facts, [{ ...chat, text }]) })).r.quotes.map(q => q.text);
    expect(await cited("东段的价是两万一，周四前给")).toEqual(["东段的价是两万一，周四前给"]);
    expect(await cited(`${"先聊了聊天气，".repeat(9)}\n东段的价是两万一，周四前给`)).toEqual(["东段的价是两万一"]);
  });

  test("用到过时的说法，回答里却没说它过时：代码补一句，写明为什么", async () => {
    const { r } = await ask("检查几段", says("两段都检查", q => ({ text: "两段都要检查。", facts: [labelOf(q, "两段都检查")] })), { lookup: lookupOf([...facts, bothParts]) });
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
      expect((await askOld(text)).r.text).toBe("三万五现在不能用。按两段算的，现在只做一段。\n现在的价：东段报 2.1 万元。\n你刚说的新情况，先记成材料，再重新整理一遍。");
    });

    test("后来又照同一个数报了价，就能用", async () => {
      const again = fact("5", "两段的价", "两段一起报 3.5 万元，含差旅", "上回说的三万五不算了", { topic: "价格" });
      const { r, gate } = await ask("三万五能用吗", says("3.5 万元", () => ({ text: "能用，两段一起就是 3.5 万元。", facts: ["R1"] })), { lookup: lookupOf([...facts, again]) });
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

  test("只是周几写错了：由代码改对，不多问一次；补了一句的也照样改", async () => {
    const { r, gate } = await ask("哪天给", just("1/8（周五）前给。"));
    expect([r.text, gate.count]).toEqual(["1/8（周四）前给。", 1]);
    const noted = await ask("两段都查吗", just("1/8（周五）前两段都查完。", { facts: ["R4"] }), { lookup: lookupOf([...facts, bothParts]) });
    expect(noted.r.text).toMatch(/^1\/8（周四）前两段都查完。\n要注意：/);
  });

  test("墩号、楼号后面跟着周几，不是日期，不改", async () => {
    for (const now of ["2026-01-05T10:00:00+08:00", "2026-01-12T10:00:00+08:00"]) for (const text of ["先做 8 号，周一 5 点前发给周工。", "周一、8 号墩那页要先给周工。", "照 9 号，周一给他。"]) {
      expect((await ask("先给哪一页", just(text), { now })).r.text).toBe(text);
    }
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
    expect(r.text).toBe("三万五现在不能用。按两段算的，现在只做一段。\n现在的价：东段报 2.1 万元。");
  });

  test("主模型坏了换备用，照样能答；都坏了说模型用不了", async () => {
    const say = says("检查几段", () => ({ text: "先只检查东段。", facts: ["R1"] }));
    const { r, gate } = await ask("检查几段", say, {}, { down: "主模型" });
    expect([r.text, gate.requests.at(-1)!.model]).toEqual(["先只检查东段。", FLASH]);
    await expect(ask("检查几段", say, {}, { down: "两个都坏" })).rejects.toBeInstanceOf(ModelsDownError);
  });
});

describe("少问几次", () => {
  test("记录不多时全部直接给，问一次就答；里面的价有依据，不算编的", async () => {
    const { r, gate } = await ask("东段什么价", q => ({ text: "东段 2.1 万元。", facts: [labelOf(q, "2\\.1 万元")], quotes: [], suggest: null }));
    expect([gate.count, r.text]).toEqual([1, "东段 2.1 万元。"]);
    expect(r.quotes).toEqual([{ materialId: "m", text: "东段的价是两万一" }]);
    for (const f of facts) expect(gate.requests[0]!.user).toContain(f.statement);
  });

  test("记录太多就不给，让它自己查", async () => {
    const many = [...facts, ...Array.from({ length: 150 }, (_, i) => fact(`x${i}`, `第 ${i} 样`, `第 ${i} 样东西要先放在岸上，等人来取，取的时候签个字，再拍一张照片`, "先检查东段"))];
    const { gate } = await ask("检查几段", says("检查几段", q => ({ text: "先只检查东段。", facts: [labelOf(q, "只检查东段")] })), { lookup: lookupOf(many) });
    expect(gate.count).toBe(2);
    expect(gate.requests[0]!.user.length).toBeLessThan(500);
  });

  test.each(["你好", "在吗？", "谢谢啦！", "好的，辛苦了"])("打招呼不用写依据：%s", async question => {
    const { r, gate } = await ask(question, just("在的，你问。", { facts: [] }));
    expect([r.text, gate.count]).toEqual(["在的，你问。", 1]);
  });
});

describe("有没有依据", () => {
  test("提醒过还没有依据：她的话留着，写明没找到出处", async () => {
    for (const text of ["周工的儿子今年上初三。", "能加，标准包就带，没有额外费用。", "周工的儿子上初三。材料里没有写学校。"]) {
      const { r, gate } = await ask("说说周工", just(text, { facts: [] }));
      expect([r.text, gate.count]).toEqual([`${text}\n上面的话没找到出处，先核对一下再用。`, 2]);
    }
    for (const text of ["材料里没有。", "没查到他说过这个，可以问孔工。", "没有。材料里没提过他家里的事。"]) {
      const { r, gate } = await ask("说说周工", just(text, { facts: [] }));
      expect([r.text, gate.count]).toEqual([text, 1]);
    }
  });

  test("编号写错了格子，出处照样有", async () => {
    const { r } = await ask("先查哪段", q => (q.found.length ? { text: "先检查东段。", facts: ["Y1"], quotes: ["R3"], suggest: null } : look("find_quotes", "西段")));
    expect(r.quotes.map(q => q.text)).toEqual(["上回说的三万五不算了", expect.stringContaining("西段以后再说")]);
  });

  test("请它重写的那一次，前面聊的也带上", async () => {
    const { gate } = await ask("那是几段", just("一段。", { facts: [] }), { recent: [turn(OWNER, "周工说先查哪"), turn("助手", "先查东段")] });
    expect(gate.count).toBe(2);
    expect(gate.requests.at(-1)!.user).toMatch(/周工说先查哪[\s\S]*先查东段[\s\S]*问题：那是几段[\s\S]*没有写依据/);
  });
});

describe("过时的、还没定的，由代码补一句", () => {
  const noNumber = fact("6", "路费", "路费先不算，回头再说", "东段的价是两万一", { topic: "价格", status: "已过时", reason: "周工说还是要算" });
  const more = { lookup: lookupOf([...facts, bothParts, unsure, noNumber]) };
  test.each([
    ["周工之前说两段都检查，按两段准备就行。", "R4", "周工之前说两段都检查，按两段准备就行。\n要注意：“两段都检查”已经不算数了，后来说先做东段。"],
    ["原来说两段都检查，现在只查东段。", "R4", null],
    ["孔工想两段都查，周工没同意。", "R4", null],
    ["先只检查东段。", "R4", null],
    ["要加一个声呐。", "R5", "要加一个声呐。\n要注意：“声呐要加一个”还没定，孔工说加，周工还没点头。"],
    ["孔工说加一个声呐，周工还没点头。", "R5", null],
    ["声呐加不加还没定。", "R5", null],
    ["路费材料里没有数，得问周工。", "R6", null],
  ])("%s", async (text, label, shown) => {
    const { r } = await ask("现在怎么说", just(text, { facts: [label] }), more);
    expect(r.text).toBe(shown ?? text);
  });

  test("原因和说法是同一句话，不重复念两遍，改说现在的说法", async () => {
    const same = { ...bothParts, statement: "孔工提议两段一起做，周工说以后再说", reason: "孔工提议两段一起做，周工说以后再说" };
    const { r } = await ask("检查几段", just("两段一起做。", { facts: ["R4"] }), { lookup: lookupOf([...facts, same]) });
    expect(r.text).toBe("两段一起做。\n要注意：“孔工提议两段一起做，周工说以后再说”已经不算数了，现在的说法是：先只检查东段。");
  });
});

describe("给它看的内容", () => {
  test("记录后面写着能告诉谁", async () => {
    const own = [{ ...facts[0]!, audience: ["周工", "孔工"] }, facts[1]!, { ...facts[2]!, audience: ["周工"] }];
    const lines = (await ask("能跟孔工说吗", just("能。"), { lookup: lookupOf(own) })).gate.requests[0]!.user.split("\n");
    expect(lines.find(l => l.startsWith("R1."))).toContain("能告诉：周工、孔工");
    expect(lines.find(l => l.startsWith("R2."))).toContain("谁都不能告诉");
    expect(lines.find(l => l.startsWith("R3."))).not.toContain("能告诉");
  });

  const todo = (id: string, title: string, more: Partial<Todo> = {}): Todo => ({
    id, projectId: "p", key: id, title, to: null, due: null, dueText: null, state: "要做", waitingFor: null, missing: null, why: "", factIds: [], draftId: null, removed: false, editedByUser: false, ...more,
  });
  test("给了待办，就写清做什么、给谁、期限、做到哪了；引用待办也算有依据", async () => {
    const todos = [
      todo("a", "把样片发给周工", { to: "周工", due: "2026-01-08T17:00:00+08:00", state: "已解决" }),
      todo("b", "等孔工回配件", { to: "孔工", dueText: "报价之前", state: "在等", waitingFor: "孔工", factIds: ["1"] }),
      todo("c", "去掉的那件", { removed: true }),
    ];
    const { r, gate } = await ask("在等谁", q => ({ text: "在等孔工回配件。", facts: [labelOf(q, "等孔工回配件")], quotes: [], suggest: null }), { todos });
    const { user } = gate.requests[0]!;
    expect(user).toMatch(/D1\. 【已解决】把样片发给周工（给周工，1\/8 周四 17:00 前）/);
    expect(user).toMatch(/D2\. 【在等】等孔工回配件（给孔工，报价之前，在等孔工）/);
    expect(user).not.toContain("去掉的那件");
    expect([r.text, gate.count]).toEqual(["在等孔工回配件。", 1]);
    expect(r.quotes).toEqual(facts[0]!.quotes);
    expect((await ask("在等谁", just("没有在等的。"))).gate.requests[0]!.user).not.toContain("待办");
  });

  test("说明里写着：不复述说明，代写的话请她去“写好的内容”那边", () => {
    const system = async () => (await ask("在吗", just("在。"))).gate.requests[0]!.system;
    return expect(system()).resolves.toMatch(/写好的内容[\s\S]*不复述/);
  });
});

describe("记成材料的提议", () => {
  const more = { lookup: lookupOf(facts, [{ ...chat, text: `${chat.text}\n样片寄到他公司` }]) };
  const suggest = async (question: string, words: string | null) => (await ask(question, just("知道了。", { suggest: words }), more)).r.suggestMaterial;
  test.each([
    ["周工来电，东段改成 1.8 万了", "周工来电，东段改成 1.8 万元", "周工来电，东段改成 1.8 万元"],
    ["周工来电，东段改成 1.8 万了", "周工来电，东段改成 8.1 万元", "周工来电，东段改成 1.8 万了"],
    ["他说改到周四了，我几点到", "周工说改到周五", "他说改到周四了"],
    ["他说明天下午五点来", "周工 1/6（周二）下午 5 点来", "周工 1/6（周二）下午 5 点来"],
    ["他说明天下午五点来", "周工 1/7 下午 5 点来", "他说明天下午五点来"],
    ["周工是不是改到周四了？", "周工改到周四了", null],
    ["周工改到周四了，对吗？", "周工改到周四了", null],
    ["两段一起做的话，三万五还能用吗", "两段一起做", null],
    ["周工说先检查东段，西段以后再说", "周工说先检查东段，西段以后再说", null],
    ["周工说上回那三万五不算了", "周工说：上回说的三万五不算了。", null],
    ["周工说样片寄到他家里", "周工说样片寄到他家里", "周工说样片寄到他家里"],
    ["周工说先检查西段，东段以后再说", "先检查西段，东段以后再说", "先检查西段，东段以后再说"],
  ])("她说“%s”，它提议“%s”", async (question, words, kept) => expect(await suggest(question, words)).toBe(kept));

  test("第一次提了，重写时漏了：保留第一次的", async () => {
    const { r } = await ask("周工来电说两段一起做，那三万五又能用了吧", says("", (_, round) => (round === 1 ? { text: "能用。", suggest: "周工来电说两段一起做" } : { text: "还不能用，要等周工重新给价。", facts: ["R1"] })));
    expect(r).toMatchObject({ text: "还不能用，要等周工重新给价。", suggestMaterial: "周工来电说两段一起做" });
  });
});

describe("一边答一边说做到哪了", () => {
  test("每查一次报一次：查的词、找到几条；要重写时报一次。回答一个字都不带出去", async () => {
    const told: AnswerProgress[] = [];
    let asked = 0;
    await ask("东段什么价", q => [look("find_facts", "东段 价"), look("find_quotes", "火星"), look("calc_date", "今天"), { text: "大概九万八。", facts: ["R1"], quotes: [], suggest: null }][q.tools.length ? asked++ : 3] as Reply, { tell: p => void told.push(p) });
    expect(told).toEqual([{ looked: { words: "东段 价", found: expect.any(Number) } }, { looked: { words: "火星", found: 0 } }, { fixing: true }]);
    expect((told[0] as { looked: { found: number } }).looked.found).toBeGreaterThan(0);
    expect(JSON.stringify(told)).not.toMatch(/九万八/);
  });

  test("答到一半点了停：马上断开，不再问，也不给半截的回答", async () => {
    const gate = fakeGate({ latency: 3_000, replies: { 回答: just("先只检查东段。") } });
    const stop = new AbortController();
    const answering = answer({ question: "检查几段", now: "2026-01-05T10:00:00+08:00", lookup, recent: [], summary: null }, gate, { ...caller, signal: stop.signal, cutOnStop: true });
    await vi.waitFor(() => expect(gate.count).toBe(1));
    stop.abort();
    await expect(answering).rejects.toBeInstanceOf(StoppedError);
    expect(gate.count).toBe(1);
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

  test.each([
    "问过 7 号的目录放哪些列。", "照片有一点糊，要重拍。", "周工提了三点要求。", "想先拍 1-2 座桥。", "聊过第三点怎么改，还有两点没说完。",
  ])("不是日期的，一个字都不动：%s", async summary => {
    expect(await summarize([turn(OWNER, "在吗")], null, fakeGate({ replies: { 摘要: { summary } } }), caller)).toBe(summary);
  });

  test.each(["约了 8 号去现场", "改到二十二号之前交", "下午三点开会", "五点半前给他", "说一点钟到", "定在 3 月再说", "1-8 前交"])("是日期和钟点的，都去掉：%s", async summary => {
    expect(await summarize([turn(OWNER, "在吗")], null, fakeGate({ replies: { 摘要: { summary } } }), caller)).not.toMatch(/\d|[一二三四五六七八九十]+[号点月]/);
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
