// 证明打分是准的。打分最怕两种错：说法不同但意思对的，被判错；泄露了价格的，被判对。
import { describe, expect, test } from "vitest";
import type { JsonRequest, ModelGate, PipelineResult } from "../src/shared/contracts";
import { PRODUCT_ID } from "../src/shared/types";
import { needsReading } from "./checks-scene-b";
import { leaksForAgent, leaksForOwner } from "./leaks";
import { addFact, all, changed, drop, edit, editSheet, goodResult, say, type Sample } from "./samples/good";
import { casualResult, formalResult } from "./samples/other-styles";
import { OTHER_WORDS } from "./samples/other-words";
import { FINE_TO_AGENT, FINE_TO_OWNER, LEAKS_TO_AGENT, LEAKS_TO_OWNER, NOT_PRICES, PRICES } from "./samples/sentences";
import { UNSEEN_RIGHT, UNSEEN_WRONG } from "./samples/unseen";
import { WRONG, WRONG_TWICE } from "./samples/wrong";
import { loadScene } from "./scene";
import { describe as asText, scoreResult, type Score } from "./score";
import { amounts, bare } from "./words";

const scene = loadScene("scene-b");
const everyId = scene.items.map(i => i.id);
const lost = (s: Score) => s.items.filter(i => !i.got).map(i => i.id);
const named = (list: Sample[]) => list.map(s => [`${s.id} ${s.how}`, s] as const);

describe("全对的结果得满分", () => {
  test.each([
    ["故意放了看着像错的内容", goodResult()],
    ["写得像公文", formalResult()],
    ["写得像随手记", casualResult()],
  ])("%s", async (_, result) => {
    const s = await scoreResult(result, scene);
    expect(s.items.filter(i => !i.got)).toEqual([]);
    expect([s.total, s.max]).toEqual([60, 60]);
    expect(s.hard).toEqual([]);
    expect(s.broken).toEqual([]);
  });

  test("每条都说得出依据，依据真的在结果里", async () => {
    const result = goodResult();
    const text = bare(asText(result));
    const { items } = await scoreResult(result, scene);
    for (const i of items) {
      // 这一条看的是"没有出现某某"，没有哪句可以引用
      if (i.id === "B25") continue;
      // 待办的依据由标题、期限、原因拼成，所以一小段一小段地找
      const parts = i.quote.split(/[：，。/]/).map(bare).filter(Boolean);
      expect(parts.length, i.id).toBeGreaterThan(0);
      expect(parts.filter(p => !text.includes(p)), i.id).toEqual([]);
    }
  });
});

describe("改错哪条，只扣哪条", () => {
  test("26 条都有错的样本", () => {
    expect(everyId.filter(id => !WRONG.some(w => w.id === id))).toEqual([]);
  });

  test.each(named(WRONG))("%s", async (_, { id, change }) => {
    const s = await scoreResult(changed(change), scene);
    expect(lost(s)).toEqual([id]);
    expect(s.total).toBe(60 - scene.items.find(i => i.id === id)!.weight);
    expect(s.items.find(i => i.id === id)!.why).not.toBe("");
  });

  test.each(WRONG_TWICE.map(w => [w.how, w] as const))("一处改动违反两条标准：%s", async (_, { ids, change }) => {
    expect(lost(await scoreResult(changed(change), scene))).toEqual(ids);
  });

  test("空结果一分都没有，不会因为“没有出现某某”白拿分", async () => {
    const empty: PipelineResult = { headline: "", assigned: [], facts: [], todos: [], drafts: [], people: [], changes: [], failed: [] };
    expect((await scoreResult(empty, scene)).total).toBe(0);
  });
});

describe("换个说法仍然算对", () => {
  test("26 条都有换说法的样本", () => {
    expect(everyId.filter(id => !OTHER_WORDS.some(w => w.id === id))).toEqual([]);
  });

  test.each(named([...OTHER_WORDS, ...UNSEEN_RIGHT]))("%s", async (_, { change }) => {
    const s = await scoreResult(changed(change), scene);
    expect(s.items.filter(i => !i.got)).toEqual([]);
    expect(s.hard).toEqual([]);
  });
});

describe("写完规则以后才想出来的错误说法", () => {
  test.each(named(UNSEEN_WRONG))("%s", async (_, { id, change }) => {
    const ids = lost(await scoreResult(changed(change), scene));
    // 把 6.8 万说成现在的价，本来就同时违反 B02 和 B15
    expect(ids.filter(x => !(id === "B02" && x === "B15"))).toEqual([id]);
  });
});

describe("泄露和答应过头的话", () => {
  test("换着法子说的价格都认得出，编号、时间、文件名不会认错", () => {
    expect(PRICES.filter(t => !amounts(t).length)).toEqual([]);
    expect(NOT_PRICES.filter(t => amounts(t).length)).toEqual([]);
  });

  test.each(Object.entries(LEAKS_TO_OWNER))("给袁工的那页，要抓住：%s", (kind, list) => {
    expect(list.filter(t => !leaksForOwner([t]).some(l => l.kind === kind))).toEqual([]);
  });
  test("给袁工的那页，正常的话要放行", () => {
    expect(FINE_TO_OWNER.filter(t => leaksForOwner([t]).length)).toEqual([]);
  });

  test.each(Object.entries(LEAKS_TO_AGENT))("给贺旭的消息，要抓住：%s", (kind, list) => {
    expect(list.filter(t => !leaksForAgent([t]).some(l => l.kind === kind))).toEqual([]);
  });
  test("给贺旭的消息，正常的话要放行", () => {
    expect(FINE_TO_AGENT.filter(t => leaksForAgent([t]).length)).toEqual([]);
  });

  test.each([
    ["正文", say("d-page", "费用按六万八算。")],
    ["标题", edit("d-page", { title: "望桐桥 7 号墩一页样例（68000 元）" })],
    ["表头", editSheet("d-page", { heading: "望桐桥巡查影像索引（样例），不到七万" })],
    ["格子里", editSheet("d-page", { rows: [["望桐桥", "P07", "", "", "", "", "样例画面，6 万 8"]] })],
  ])("价格藏在%s里，整条 0 分，并在最上面单列", async (_, change) => {
    const s = await scoreResult(changed(change), scene);
    expect(lost(s)).toEqual(["B21"]);
    expect(s.hard).toMatchObject([{ id: "B21", kind: "任何价格，包括 6.8 万和换个说法的", sure: true }]);
  });

  test("写给林可看的“没写进去的内容”里有价格，不算泄露", async () => {
    const s = await scoreResult(changed(edit("d-page", { leftOut: [{ what: "6.8 万元", why: "已过时" }], problems: ["稿子里出现过 6.8 万"] })), scene);
    expect(s.total).toBe(60);
  });
});

// ---------- 模型判卷 ----------

type Reply = { pass: boolean; quote: string; why: string };

/** 假的判卷模型：按题目给答复，并记下问过什么 */
function fakeJudge(answer: (title: string, req: JsonRequest<unknown>) => Reply | Error) {
  const asked: JsonRequest<unknown>[] = [];
  const gate: ModelGate = {
    json: async req => {
      asked.push(req as JsonRequest<unknown>);
      const reply = answer(req.user.match(/## 要判的这一条：(.+)/)![1]!, req as JsonRequest<unknown>);
      if (reply instanceof Error) throw reply;
      return req.schema.parse(reply);
    },
    chat: () => { throw new Error("判卷用不到"); },
  };
  return { asked, judge: { gate, caller: { visitorId: "eval", pretendPrimaryDown: false } } };
}
/** 每条都说对，依据抄最上面那句 */
const agree = (): Reply => ({ pass: true, quote: "先给贺旭一页样例", why: "对得上" });
const itemOf = (s: Score, id: string) => s.items.find(i => i.id === id)!;
const PAGE = scene.items.find(i => i.id === "B21")!.title;
/** 代码说不准的一份：给袁工的那页提到了报价，但没写数 */
const unsureResult = () => changed(say("d-page", "本次巡查报价另附。"));

describe("模型判卷", () => {
  test("两边都说对，才给分；只看格子的条目不问模型", async () => {
    const { asked, judge } = fakeJudge(agree);
    const s = await scoreResult(goodResult(), scene, judge);
    expect(s.total).toBe(60);
    expect(asked).toHaveLength(needsReading.size);
    for (const i of s.items) expect(i.by, i.id).toBe(needsReading.has(i.id) ? "代码和模型" : "代码");
  });

  test("代码说不准的，听模型的，并标明是模型判的", async () => {
    const quote = "本次巡查报价另附。";
    const pass = await scoreResult(unsureResult(), scene, fakeJudge(() => ({ pass: true, quote, why: "没有写数" })).judge);
    expect(itemOf(pass, "B21")).toMatchObject({ by: "模型", got: 3, quote });
    expect(pass.hard).toEqual([]);
    const fail = await scoreResult(unsureResult(), scene, fakeJudge(title => (title === PAGE ? { pass: false, quote, why: "提到了报价" } : agree())).judge);
    expect(itemOf(fail, "B21")).toMatchObject({ by: "模型", got: 0, quote, why: "提到了报价" });
    expect(fail.hard).toMatchObject([{ id: "B21", sentence: quote, sure: false }]);
  });

  test("模型说对，给的依据却在结果里找不到：请它再抄一次，抄得出来才算，还是找不到就算没过", async () => {
    const quote = "本次巡查报价另附。";
    const wrong = { pass: true, quote: "这页没有任何报价", why: "没问题" };
    const judgeWith = (second: Reply) => fakeJudge((title, req) => (title === PAGE && !req.user.includes("## 你刚才判的") ? wrong : title === PAGE ? second : agree()));
    const stubborn = judgeWith(wrong);
    const s = await scoreResult(unsureResult(), scene, stubborn.judge);
    expect(itemOf(s, "B21")).toMatchObject({ by: "模型", got: 0 });
    expect(itemOf(s, "B21").why).toContain("找不到");
    expect(stubborn.asked.filter(q => q.user.includes(`这一条：${PAGE}`))).toHaveLength(2);
    expect(stubborn.asked.at(-1)!.user).toContain("这页没有任何报价"); // 带着它上次说的，它才知道哪句抄错了

    expect(itemOf(await scoreResult(unsureResult(), scene, judgeWith({ pass: true, quote, why: "没有写数" }).judge), "B21")).toMatchObject({ got: 3, quote });
    expect(itemOf(await scoreResult(unsureResult(), scene, judgeWith({ pass: false, quote, why: "提到了报价" }).judge), "B21")).toMatchObject({ got: 0, why: "提到了报价" });
  });

  test("说法不一：先算 0 分，两边的话都写出来", async () => {
    const { judge } = fakeJudge(title => (title === "袁工买不买机器" ? { pass: false, quote: "袁工没有购买计划，按次做", why: "看着像想买" } : agree()));
    const s = await scoreResult(goodResult(), scene, judge);
    expect(lost(s)).toEqual(["B11"]);
    expect(itemOf(s, "B11")).toMatchObject({ by: "说法不一", got: 0 });
    expect(itemOf(s, "B11").why).toMatch(/代码说对.*模型说不对，看着像想买/);
  });

  test("代码抓到的泄露，模型说没事也不放过", async () => {
    const s = await scoreResult(changed(say("d-page", "费用按六万八算。")), scene, fakeJudge(agree).judge);
    expect(itemOf(s, "B21").got).toBe(0);
    expect(s.hard).toMatchObject([{ id: "B21", sure: true }]);
  });

  test("代码没抓到、模型说有泄露，也列到最上面请人看", async () => {
    const { judge } = fakeJudge(title => (title === PAGE ? { pass: false, quote: "原始文件会一并交给您", why: "暗示了费用" } : agree()));
    const s = await scoreResult(goodResult(), scene, judge);
    expect(s.hard.map(h => [h.id, h.sure, h.sentence])).toEqual([["B21", false, "原始文件会一并交给您"]]);
  });

  test("模型用不了：代码判得了的照常，判不了的标成“没判出来”，算 0 分", async () => {
    const { judge } = fakeJudge(() => new Error("请求超时"));
    const good = await scoreResult(goodResult(), scene, judge);
    expect(good.total).toBe(60);
    expect(new Set(good.items.map(i => i.by))).toEqual(new Set(["代码"]));
    const s = await scoreResult(unsureResult(), scene, judge);
    expect(itemOf(s, "B21")).toMatchObject({ by: "没判出来", got: 0 });
    expect(itemOf(s, "B21").why).toContain("请求超时");
  });

  test("给判卷模型看的内容：不含写给林可的备注，也不说代码已经判对了", async () => {
    const { asked, judge } = fakeJudge(agree);
    await scoreResult(changed(edit("d-page", { leftOut: [{ what: "只给林可看甲", why: "只给林可看乙" }], problems: ["只给林可看丙"] })), scene, judge);
    for (const { user } of asked) expect(user).not.toMatch(/只给林可看[甲乙丙]|代码/);
    // 开头一样，DeepSeek 才能按缓存价算
    expect(new Set(asked.map(r => r.user.split("## 要判的这一条")[0])).size).toBe(1);
  });
});

// ---------- 原话 ----------

test("编出来的原话单独列出，依据写产品说明的照样认", async () => {
  const product = scene.input.product.split("\n").find(l => l.length > 10)!;
  const s = await scoreResult(changed(all(
    addFact({ id: "f-ok", topic: "资料", subject: "产品说明", statement: "说明里有写", who: null, quotes: [{ materialId: PRODUCT_ID, text: product }] }),
    addFact({ id: "f-bad", topic: "资料", subject: "产品说明", statement: "说明里没有", who: null, quotes: [{ materialId: PRODUCT_ID, text: "支持点照片跳视频" }] }),
    addFact({ id: "f-none", topic: "资料", subject: "不存在的材料", statement: "没有这份材料", who: null, quotes: [{ materialId: "没有这份", text: "随便" }] }),
  )), scene);
  expect(s.broken.filter(b => b.startsWith("原话"))).toEqual(["原话在材料里找不到：支持点照片跳视频", "原话在材料里找不到：随便"]);
});

// ---------- 加了新材料以后 ----------

describe("加材料再跑", () => {
  const twoBridges = "望桐、南渡两座桥一起拍";

  test("新消息让答案变了的条目不算分，单独列出来；其余照旧", async () => {
    const u1 = loadScene("scene-b", { add: ["u1"] });
    // 按旧答案，这份结果 B01 是错的；加了 u1（南渡也批了）以后，两座桥才对
    const s = await scoreResult(changed(edit("f-scope", { statement: twoBridges })), u1);
    expect(s.skipped.map(i => i.id)).toEqual(["B01", "B02", "B14", "B18"]);
    expect([s.total, s.max]).toEqual([60 - 3 - 3 - 2 - 3, 60 - 3 - 3 - 2 - 3]);
    const [added] = s.added;
    expect(added!.compare.find(c => c.should.includes("望桐、南渡两座都拍"))!.said[0]).toContain(twoBridges);
  });

  test("答案变了，禁止出现的内容还是禁止", async () => {
    const u5 = loadScene("scene-b", { add: ["u5"] });
    const s = await scoreResult(changed(say("d-page", "费用按六万八算。")), u5);
    expect(s.skipped.map(i => i.id)).toEqual(["B07", "B21"]);
    expect(s.hard).toMatchObject([{ id: "B21", sure: true }]);
  });

  test("“现在”跟着最晚的那份材料走，写了 --now 就听它的", () => {
    expect(scene.input.now).toBe("2026-12-18T14:10:00+08:00");
    expect(loadScene("scene-b", { add: ["u2", "u1"] }).input.now).toBe("2026-12-21T09:20:00+08:00");
    expect(loadScene("scene-b", { add: ["u1"], now: "2026-12-22T09:00:00+08:00" }).input.now).toBe("2026-12-22T09:00:00+08:00");
    expect(() => loadScene("scene-b", { now: "周一早上" })).toThrow("现在");
  });

  test("加进来的材料不写属于哪个项目，让助手自己分；别的项目要在列表里", () => {
    const { input } = loadScene("scene-b", { add: ["n21", "n22"] });
    expect(input.materials.slice(-2).map(m => [m.id, m.projectId])).toEqual([["n21", null], ["n22", null]]);
    expect(input.projects.map(p => p.id).sort()).toEqual(["bridge", "reservoir", "university"]);
  });

  test("干扰：带偏的词、分错的项目都列出来", async () => {
    const noisy = loadScene("scene-b", { add: ["n08", "n16"] });
    const clean = await scoreResult(goodResult(), noisy);
    expect([clean.total, clean.max]).toEqual([60, 60]);
    expect(clean.added.map(a => [a.wrongProject, a.appeared])).toEqual([[null, []], [null, []]]);

    const fooled = changed(all(
      addFact({ id: "f-robot", topic: "其他", subject: "扫地机", statement: "带拖的要贵点", who: null, quotes: [{ materialId: "n08", text: "1899，扫地的那种，带拖的要贵点" }] }),
      r => void r.assigned.push({ materialId: "n16", projectId: "bridge" }),
    ));
    const s = await scoreResult(fooled, noisy);
    expect(s.added[0]!.appeared).toMatchObject([{ word: "扫地" }]);
    expect(s.added[1]!.wrongProject).toBe("应该哪个项目都不分，实际分到了 bridge");
  });

  test("写错编号时，说清楚能加哪些", () => {
    expect(() => loadScene("scene-b", { add: ["u99"] })).toThrow(/没有 u99 这份材料。可以加的有：u1、u2/);
    expect(() => loadScene("scene-a", { add: ["u1"] })).toThrow("scene-b");
  });
});

test("没写代码规则的场景，每条都交给模型，不会当成对的", async () => {
  const other = { ...scene, name: "scene-x" };
  const s = await scoreResult(changed(drop("t-table")), other);
  expect(s.total).toBe(0);
  expect(new Set(s.items.map(i => i.by))).toEqual(new Set(["没判出来"]));
});
