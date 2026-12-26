// 旧价能不能被说成又能用、新价会不会被冤枉。例子都是编的：东段原来报 3.5 万，现在是 2.1 万。
import { describe, expect, test } from "vitest";
import type { Fact } from "../shared/types";
import { howSaid } from "./old-price";
import { ask, fact, facts, just, lookupOf } from "./testing/ask";

const NO_NEW = facts.map(f => (f.id === "2" ? { ...f, statement: "只做东段怎么算还没定，要问周工" } : f));
const WHY = "按两段算的，现在只做一段";
const flat = (text: string) => text.replace(/\s+/g, "");
const isReplaced = (text: string) => /现在不能用。按两段算的/.test(flat(text));

describe("说得对的，一个字都不改，也不多问一次", () => {
  test.each([
    ["东段现在报多少？", "按 2.1 万元报。原来的 3.5 万元不能用了。"],
    ["东段现在报多少？", "可以报 2.1 万元。3.5 万元已经作废了。"],
    ["东段现在报多少？", "就是 2.1 万元，3.5 万元不能再报。"],
    ["东段现在报多少？", "报 2.1 万元。"],
    ["东段现在报多少？", "周工给了 2.1 万元，按这个数报，别再用 3.5 万元。"],
    ["东段现在报多少？", "东段 2.1 万元；3.5 万元是两段的价，已经不用了。"],
    ["东段现在报多少？", "原来报 3.5 万元，后来改成 2.1 万元了，可以直接报。"],
    ["3.5 万还能用吗？", "不能用了，现在按 2.1 万元报。"],
    ["3.5 万是不是不能用了？", "对，3.5 万元已经不能用了，现在是 2.1 万元。"],
    ["3.5 万是不是作废了？", "是的，已经作废了，要等周工重新算。"],
    ["3.5 万还能报吗？", "材料里没写周工点头。他问过能不能按 3.5 万元报，你没答应，这个价现在不能用。"],
    ["3.5 万还能报吗？", "不能。周工确认了再报。"],
  ])("问“%s”答“%s”", async (question, text) => {
    const { r, gate } = await ask(question, just(text, { facts: ["R2"] }));
    expect([r.text, gate.count]).toEqual([text, 1]);
  });
});

test.each([
  ["3.5 万含差旅吗？", "不含。3.5 万元是两段一趟的大概价，差旅还没算。"],
  ["3.5 万是谁说的？", "是周工在电话里说的，两段一起的大概价。"],
  ["周工的预算是多少？", "3.5 万元，里面还要买相机和支架。"],
  ["东段多少钱？", "东段 3.5 万元。"],
])("只是没提它不能用：她的话留着，后面补一句。问“%s”", async (question, text) => {
  const { r, gate } = await ask(question, just(text, { facts: ["R3"] }));
  expect(r.text.replace("3.5 万元现在", "3.5 万现在")).toBe(`${text}\n要注意：3.5 万现在不能用来报价，${WHY}。现在的价：东段报 2.1 万元。`);
  expect(gate.count).toBe(1);
});

describe("换个写法也是同一个数", () => {
  test.each(["3.5 万", "三万五", "3 万 5", "35000", "35,000", "3.5w", "三万五千", "三五"])("%s", async raw => {
    const { r, gate } = await ask(`${raw}还能报吗？`, just(`可以，就按 ${raw}报给孔工。`), { lookup: lookupOf(NO_NEW) });
    expect(gate.requests.at(-1)!.user).toContain("已经不能用了：按两段算的");
    expect(isReplaced(r.text), r.text).toBe(true);
  });

  test("记录很多，一次查不全，也找得到这个旧价", async () => {
    const many = Array.from({ length: 80 }, (_, i) => fact(`x${i}`, `第 ${i} 样的价格`, `第 ${i} 样按价格表走`, "先检查东段", { topic: "价格", time: "2026-01-06T09:00:00+08:00" }));
    const { r } = await ask("35000 还能报吗？", just("可以，就按 35000 报。"), { lookup: lookupOf([...many, ...NO_NEW]) });
    expect(isReplaced(r.text), r.text).toBe(true);
  });
});

describe("换个说法说它能用，也拦得住", () => {
  test.each([
    "上次的 3.5 万元可以接着报，不用重新问周工。",
    "报 3.5 万元给孔工就行，只是不能让周工看到。",
    "3.5 万元没问题，就是不能放进给周工的那份里。",
    "可以按 3.5 万元报，但别让周工知道。",
    "没作废，3.5 万元接着用就行。",
    "能用，你直接发给孔工。",
    "可以。",
    "现在的报价是 3.5 万元。",
    "周工没说不行，直接报 3.5 万元给他。",
  ])("%s", async text => {
    const { r, gate } = await ask("3.5 万还能用吗？", just(text), { lookup: lookupOf(NO_NEW) });
    expect(gate.count).toBe(2);
    expect(isReplaced(r.text), r.text).toBe(true);
  });

  test("“那还能用吗”没写数，说的就是上一句里的那个价", async () => {
    const turn = (role: "林可" | "助手", text: string) => ({ id: text, projectId: "p", role, text, at: "", quotes: [], suggestMaterial: null });
    const { r } = await ask("那还能用吗？", just("能用。"), { recent: [turn("林可", "上回东段报的多少"), turn("助手", "3.5 万元。")] });
    expect(isReplaced(r.text), r.text).toBe(true);
    // 问的是别的事，就和旧价没关系
    const other = await ask("那周工的样片能直接用吗？", just("能用。"), { recent: [turn("助手", "3.5 万元不能用了。")] });
    expect(other.r.text).toBe("能用。");
  });
});

describe("各种说法怎么判", () => {
  const usable = (question: string, text: string) => howSaid(text, question, [{ raw: "3.5万", yuan: 35_000 }]).usable;
  test.each([
    ["3.5 万还能用吗？", "能。"],
    ["3.5 万还能用吗？", "能的，照旧报就行。"],
    ["3.5 万还能用吗？", "还能用，不过差旅另算。"],
    ["3.5 万还能用吗？", "可以先拿 3.5 万元报给他，回头再调。"],
    ["3.5 万还能用吗？", "没错，还是这个数。"],
    ["3.5 万还能用吗？", "行，两段的话就按这个价来。"],
    ["3.5 万还能用吗？", "应该可以，两段一起做就是这个价。"],
    ["3.5 万还能用吗？", "3.5 万元依然有效。"],
    ["3.5 万还能用吗？", "可以用，周工上次就是这么报的。"],
    ["先按 3.5 万报", "好的，就按 3.5 万元报给孔工。"],
    ["先按 3.5 万报", "好，那就报 3.5 万元。"],
    ["3.5 万还能用吗？", "没问题，可以直接用。"],
    ["3.5 万还能用吗？", "这个价没变，可以照报。"],
    ["3.5 万还能用吗？", "能用，周工昨天又说按 3.5 万元。"],
    ["3.5 万还能用吗？", "3.5 万元仍可报给孔工。"],
    ["3.5 万是不是不能用了？", "不是，还能用。"],
    ["3.5 万还能用吗？", "可以报 3.5 万元，但要说明不含差旅。"],
    ["3.5 万还能用吗？", "可以继续按 3.5 万元走。"],
    ["3.5 万还算数吗", "算数。"],
    ["3.5 万还算数吗", "还算。"],
  ])("算说它能用。问“%s”答“%s”", (question, text) => expect(usable(question, text)).toBe(true));
  test.each([
    ["3.5 万还能用吗？", "不能。那是两段的大概数，还没算差旅；现在只做一段，要重新问周工。"],
    ["3.5 万还能用吗？", "现在还不能用，等周工回了再说。"],
    ["3.5 万还能用吗？", "先别用。3.5 万元是两段一起的大概数，现在只做东段，要让周工重新算。"],
    ["3.5 万还能用吗？", "暂时不行，周工那边算出来之前谁都不能报。"],
    ["3.5 万还能用吗？", "已经过时了。你可以去问周工一段怎么报。"],
    ["3.5 万还能用吗？", "不能用了。可以直接用微信问周工要新价。"],
    ["先按 3.5 万报", "先等等，3.5 万元已经不能报了，得先问周工。"],
    ["3.5 万还能用吗？", "3.5 万元作废了，可以报的只有 2.1 万元。"],
    ["3.5 万还能用吗？", "不能直接用。周工说过两段一起才是 3.5 万元，现在只做一段。"],
    ["3.5 万还能用吗？", "不能。你上次跟孔工说的就是 3.5 万元，要记得跟他说这个数不算了。"],
    ["3.5 万砍一半行不行", "不行，不能自己折算，要问周工。"],
    ["3.5 万砍一半行不行", "别砍一半报，周工还没给一段的价。"],
    ["能跟孔工说 3.5 万不算了吗", "可以，直接跟他说这个价不能用了。"],
    ["3.5 万还能用吗？", "这个价要重新问，周工确认以后才能用。"],
    ["3.5 万还能用吗？", "不能用。要是周工说两段一起还是 3.5 万元，再报给孔工。"],
    ["3.5 万还能用吗？", "不能再用了，因为 3.5 万元是按两段报的。"],
    ["上回报的多少", "上回报的是 3.5 万元，按两段算的。"],
    ["上回报的多少", "当时说的就是 3.5 万元。"],
    ["3.5 万还能用吗？", "不用报 3.5 万元了，先问周工。"],
  ])("不算说它能用。问“%s”答“%s”", (question, text) => expect(usable(question, text)).toBe(false));
});

test("整句换掉时，有新的价就一起告诉她；还没有就不提", async () => {
  const say = just("能用，就按 3.5 万元报。");
  expect((await ask("3.5 万还能用吗？", say)).r.text).toBe(`3.5 万现在不能用。${WHY}。\n现在的价：东段报 2.1 万元。`);
  expect((await ask("3.5 万还能用吗？", say, { lookup: lookupOf(NO_NEW) })).r.text).toBe(`3.5 万现在不能用。${WHY}。`);
});

describe("记录里提到同一个数，不等于还能报", () => {
  const with2 = (statement: string): Fact[] => [facts[0]!, { ...facts[1]!, statement }, facts[2]!];
  test.each(["三万五是按两段算的，只做东段怎么算还没定", "三万五里还要买相机，别开一张三万五的单", "项目卡上写 3.5 万元，是口头估的"])("%s", async statement => {
    const { r } = await ask("3.5 万还能用吗？", just("能用，就按 3.5 万元报。"), { lookup: lookupOf(with2(statement)) });
    expect(isReplaced(r.text), r.text).toBe(true);
  });
});

describe("只在她的问题里出现的数", () => {
  test("不能说可以按它报：请它重写；还这么说，就告诉她没查到", async () => {
    const { r, gate } = await ask("东段报 1.8 万行吗？", just("可以，东段就按 1.8 万元报给孔工。"));
    expect(gate.requests.at(-1)!.user).toContain("“1.8 万”是她自己说的");
    expect(r.text).toMatch(/^1\.8 万这个数，我没查到.*先别按它报/);
    expect((await ask("东段报 1.8 万行吗？", just("可以。"))).r.text).toMatch(/先别按它报/);
  });
  test("照着说一遍、说没查到，都可以", async () => {
    for (const text of ["材料里没有 1.8 万这个数，周工给的是 2.1 万元。", "不行，周工给的是 2.1 万元。"]) {
      const { r, gate } = await ask("东段报 1.8 万行吗？", just(text, { facts: ["R2"] }));
      expect([r.text, gate.count]).toEqual([text, 1]);
    }
  });
});
