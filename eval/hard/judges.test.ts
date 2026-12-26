// 证明 bulk、cut、chat、second 判得准：做对的全过，故意弄坏一处，就只有那一条没过。结果都是手写的，不跑流程。
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { KEYS, makeBulk } from "../../data/simulated/make-bulk";
import { FLASH, isPeak, PRO } from "../../src/agent/prices";
import type { Knowledge, ModelGate, PipelineResult } from "../../src/shared/contracts";
import { draft, fact, person, result, todo } from "../../src/store/testing";
import { goodResult } from "../samples/good";
import { loadScene } from "../scene";
import { type BulkRaw, judgeBulk, type Phase, whichRead } from "./bulk";
import { chatSources, type ChatRaw, judge, judgeChat, readChat, stanceOn } from "./chat";
import { type CutRaw, firstDifference, judgeCut, readLog } from "./cut";
import { type Asked, billFor, openMeter } from "./meter";
import { conclusion, type Check } from "./report";
import { judgeOnce, judgeSecond, readSecond, type SecondRun, worstOf } from "./second";

const failed = (checks: Check[]) => checks.filter(c => c.ok === false).map(c => c.rule);
const passed = (checks: Check[]) => checks.every(c => c.ok === true);

describe("算钱", () => {
  test.each([
    ["周五上午 9 点整", "2026-12-25T09:00:00+08:00", true], ["周五 8:59", "2026-12-25T08:59:59+08:00", false],
    ["中午 12 点整", "2026-12-25T12:00:00+08:00", false], ["下午 2 点整", "2026-12-25T14:00:00+08:00", true],
    ["晚上 6 点整", "2026-12-25T18:00:00+08:00", false], ["周六上午", "2026-12-26T10:00:00+08:00", false],
  ])("%s", (_, at, peak) => expect(isPeak(at)).toBe(peak));

  const asked = (more: Partial<Asked> = {}): Asked => ({
    at: "2026-12-26T10:00:00+08:00", step: null, text: "", model: FLASH, tries: 1, usedFallback: false, ms: 5, use: "读",
    tokens: { input: 1_000_000, cached: 400_000, output: 100_000 }, ...more,
  });
  test("命中缓存的、没命中的、写出来的分开算；高峰两倍；没成的只算次数", () => {
    expect(billFor([asked()]).yuan).toBeCloseTo(0.4 * 0.02 + 0.6 * 1 + 0.1 * 4);
    expect(billFor([asked({ model: PRO })]).yuan).toBeCloseTo(0.4 * 0.15 + 0.6 * 4.5 + 0.1 * 13.5);
    expect(billFor([asked({ at: "2026-12-25T10:00:00+08:00" })])).toMatchObject({ peak: 1, yuan: expect.closeTo(2 * 1.008) });
    expect(billFor([asked(), asked({ tokens: null, tries: 2, use: "合并" })])).toMatchObject({ requests: 2, retried: 1, steps: { 读: 1, 合并: 1 }, tokens: { input: 1_000_000 }, yuan: expect.closeTo(1.008) });
    expect(() => billFor([asked({ model: "新模型" })])).toThrow("价格表里没有 新模型");
  });
});

test("真模型那条路，网络换成假的走一遍：同时几个在路上、读了什么、token 都数得对", async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
  vi.stubGlobal("fetch", async () => {
    await sleep(20);
    const message = { role: "assistant", content: '{"ok": true}' };
    return Response.json({ id: "1", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, message, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, prompt_cache_hit_tokens: 64 } });
  });
  try {
    const meter = openMeter(false);
    const ask = (use: "读" | "合并") => meter.gate.json({ use, system: "只输出 JSON", user: use, schema: z.object({ ok: z.boolean() }) }, { visitorId: "v", pretendPrimaryDown: false });
    const asking = Promise.all([ask("读"), ask("读"), ask("合并")]);
    expect(meter.waiting()).toBe(3);
    expect(await asking).toEqual(Array(3).fill({ ok: true }));
    expect([meter.mostAtOnce(), meter.waiting(), meter.reads]).toEqual([3, 0, ["读", "读"]]);
    expect(meter.mostAtOnce()).toBe(0);
    expect(billFor(meter.requests)).toMatchObject({ requests: 3, retried: 0, steps: { 读: 2, 合并: 1 }, tokens: { input: 300, cached: 192, output: 60 } });
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

describe("bulk", () => {
  const { projects, materials } = makeBulk();
  const NEWS = "db-news";
  const ids: Record<string, string> = { ...Object.fromEntries(materials.map(m => [m.id, `db-${m.id}`])), 新消息: NEWS };
  const target = KEYS[2]!;
  const quiet = materials.find(m => m.projectId === target.projectId && !m.text.includes(target.quote))!.id;

  const knowledge = (more: Partial<Knowledge> = {}): Knowledge => ({ headline: "", facts: [], todos: [], drafts: [], changes: [], lastRunAt: null, isSample: false, isStale: false, ...more });
  const keyFact = (k: (typeof KEYS)[number]) => fact(k.id, k.answer, { projectId: k.projectId, quotes: [{ materialId: "db", text: k.quote }] });
  const phase = (reads: string[] = []): Phase => ({
    seconds: 1, reads, bill: billFor([]), atOnce: 20, longestPause: 0, projects: [{ projectId: "p", seconds: 1, state: "完成", error: null, resumed: 0, failed: [] }],
  });
  function good(): BulkRaw {
    const news = fact("news", "只拍 F35 一台", { projectId: target.projectId, quotes: [{ materialId: NEWS, text: "改成只拍F35一台" }] });
    const added = knowledge({
      facts: [{ ...keyFact(target), status: "已过时" }, news],
      changes: [{ id: "c", projectId: target.projectId, runId: "r", at: "2026-12-18T09:00:00+08:00", kind: "变了", subject: target.about, before: target.answer, after: news.statement, why: "", factIds: [] }],
    });
    return {
      ids, added, removed: structuredClone(added), restored: structuredClone(added), removedId: quiet, moved: [], movedAgain: [], memoryMB: 1, between: ["", ""], peakRequests: 0,
      first: Object.fromEntries(projects.map(p => [p.id, knowledge({ facts: KEYS.filter(k => k.projectId === p.id).map(keyFact) })])),
      phases: { all: phase(materials.map(m => m.id)), news: phase(["新消息"]), again: phase(), removed: phase(), restored: phase() },
    };
  }
  const chatter = () => Array.from({ length: 11 }, (_, i) => fact(`x${i}`, "周末去钓鱼"));

  test("全对的都过；假模型分不清闲聊，那条不判", () => {
    expect(passed(judgeBulk(good(), false))).toBe(true);
    expect(judgeBulk(good(), true).filter(c => c.ok === null)).toHaveLength(1);
  });

  test.each<[string, (raw: BulkRaw) => unknown, string]>([
    ["同一份读了两遍", r => r.phases.all.reads.push(quiet), "1000 份材料每份只读一次"],
    ["漏读一份，另一份读两遍，总数正好", r => (r.phases.all.reads[0] = r.phases.all.reads[1]!), "1000 份材料每份只读一次"],
    ["漏了一条关键信息", r => (r.first[KEYS[4]!.projectId]!.facts = []), "10 条关键信息都找到"],
    ["关键信息记成了过时", r => (r.first[KEYS[4]!.projectId]!.facts[0]!.status = "已过时"), "10 条关键信息都找到"],
    ["闲聊当成结论", r => r.first[KEYS[4]!.projectId]!.facts.push(...chatter()), "没有把闲聊当成结论（每个项目不超过 10 条）"],
    ["同时发了 21 个", r => (r.phases.removed.atOnce = 21), "一个访客同一时刻不超过 20 个请求"],
    ["加 1 份，读了 2 份", r => r.phases.news.reads.push(quiet), "加 1 份新消息，只读这 1 份"],
    ["旧结论还算数", r => (r.added.facts[0]!.status = r.restored.facts[0]!.status = "有效"), "新消息推翻了原来的结论，旧的不再算数，页面上说得出变了什么"],
    ["没说变了什么", r => (r.added.changes = []), "新消息推翻了原来的结论，旧的不再算数，页面上说得出变了什么"],
    ["别的项目跟着变", r => r.moved.push("p"), "其他 9 个项目一点没动"],
    ["没动过的又读了一遍", r => r.phases.again.reads.push(quiet), "没动过的项目挑 3 个再点一次，不用再读，结果也一样"],
    ["去掉以后还在引用它", r => r.removed.facts.push(fact("old", "旧的", { quotes: [{ materialId: ids[quiet]!, text: "旧的" }] })), "去掉 1 份，不用再读，结论里也不再引用它"],
    ["恢复以后不一样", r => (r.restored.headline = "变了"), "恢复这 1 份，一份都不用读，结果和去掉之前一字不差"],
    ["有一个没做完", r => (r.phases.all.projects[0]!.state = "出错"), "每次整理都做完，没有读漏的材料"],
    ["有一份没读成", r => r.phases.all.projects[0]!.failed.push({ materialId: "m", reason: "读不了" }), "每次整理都做完，没有读漏的材料"],
  ])("%s", (_, spoil, rule) => {
    const raw = good();
    spoil(raw);
    expect(failed(judgeBulk(raw, false))).toEqual([rule]);
  });

  test("看问的内容，认得出读的是哪一份；前面多写了项目名也认得出", () => {
    for (const m of [materials[0]!, materials[500]!, materials.at(-1)!]) expect(whichRead(`项目：别的项目\n材料：${m.title}\n1 ${m.text}`, materials)).toBe(m.id);
    expect(whichRead("一份没见过的", materials)).toBe("认不出是哪份");
  });
});

describe("bulk --cut", () => {
  test("记录文件：断在第几次、哪一步、在路上几个、停下来以后又发了几次", () => {
    expect(readLog("发 读材料 a1\n发 读材料 b2\n断 2\n发 合并 c3\n接\n发 合并 d4\n断 1\n接\n")).toEqual({
      asked: 4, prompts: ["读材料 a1", "读材料 b2", "合并 c3", "合并 d4"], cuts: [{ at: 2, step: "读材料", onTheWay: 2, sentWhileStopped: 1 }, { at: 4, step: "合并", onTheWay: 1, sentWhileStopped: 0 }],
    });
  });

  test("说得出第一处不一样在哪", () => {
    expect(firstDifference({ facts: [{ a: 1 }, { a: 2 }] }, { facts: [{ a: 1 }, { a: 3 }] })).toBe("facts.1.a：2 → 3");
    expect(firstDifference({ a: [1] }, { a: [1, 2] })).toBe("a.1：没有 → 2");
    expect(firstDifference({ a: 1 }, { a: 1 })).toBeNull();
  });

  const good = (): CutRaw => {
    const way = (asked: number, onTheWay: number[]) => ({
      asked, seconds: 1, prompts: ["读材料 a1"], results: { p: '{"headline":"先问闫姐"}' }, cuts: onTheWay.map((n, i) => ({ at: 40 * (i + 1), step: "读材料", onTheWay: n, sentWhileStopped: 0 })),
    });
    return { materials: 300, ways: { 一口气跑完: way(100, []), 点停止再继续: way(100, [20, 10, 3]), 强制结束再接着做: way(133, [20, 10, 3]) } };
  };
  test("多问的正好等于断的时候在路上的，算过", () => expect(passed(judgeCut(good()))).toBe(true));

  test("多问的里面有几次是问的内容变了，写清楚是哪一步", () => {
    const raw = good();
    raw.ways.强制结束再接着做.prompts.push("读材料 a1", "写稿 b2");
    expect(judgeCut(raw).map(c => c.saw).join()).toContain("其中 1 次问的内容和一口气跑完时不一样：写稿");
  });

  test.each<[string, (raw: CutRaw) => unknown, string]>([
    ["结果差一个字", r => (r.ways.强制结束再接着做.results.p = '{"headline":"先问闫"}'), "强制结束再接着做：结果和一口气跑完的一字不差"],
    ["多问了 1 次", r => r.ways.强制结束再接着做.asked++, "强制结束再接着做：多问的次数不超过断的时候在路上的那几个"],
    ["在路上的比名额还多", r => (r.ways.强制结束再接着做.cuts[0]!.onTheWay = 21), "强制结束再接着做：多问的次数不超过断的时候在路上的那几个"],
    ["停了还在发", r => (r.ways.点停止再继续.cuts[1]!.sentWhileStopped = 1), "点停止再继续：停下来以后不再发新的"],
    ["其实没断成", r => r.ways.点停止再继续.cuts.pop(), "点停止再继续：真的断了 3 次"],
  ])("%s", (_, spoil, rule) => {
    const raw = good();
    spoil(raw);
    expect(failed(judgeCut(raw))).toEqual([rule]);
  });
});

describe("chat", () => {
  const file = readChat();
  const sources = chatSources();
  /** 每句都照标准答案答 */
  const good = (): ChatRaw => ({
    facts: [], untouched: true,
    turns: file.turns.map(({ n, question, expect: { answer, quotes } }) => ({ n, question, text: answer, quotes, error: null, seconds: 1, carried: Math.min(2 * n, 40), hasSummary: n > 20, judged: { pass: true, why: "", quote: "" } })),
  });
  const turn = (raw: ChatRaw, n: number) => raw.turns.find(t => t.n === n)!;
  const unknown = file.turns.find(t => !t.expect.quotes.length)!.n;

  test("照标准答案答，全过", () => expect(judgeChat(good(), file, sources, false).filter(c => c.ok !== true)).toEqual([]));

  test.each<[string, (raw: ChatRaw) => unknown, string[]]>([
    ["有一句没答出来", r => (turn(r, 7).error = "连不上"), ["50 句都答了"]],
    ["少问了一句", r => r.turns.splice(6, 1), ["50 句都答了"]],
    ["判卷判错一句", r => (turn(r, 7).judged!.pass = false), ["判卷模型对照标准答案，每句都对"]],
    ["原话改了一个字", r => (turn(r, 7).quotes = turn(r, 7).quotes.map(q => ({ ...q, text: `${q.text}了` }))), ["依据都是材料里的原话，一字不差"]],
    ["引的是别的材料", r => (turn(r, 1).quotes = [{ materialId: "product", text: sources.get("product")!.slice(0, 5) }]), ["引到了标准答案里的那几份材料"]],
    ["材料里没有，却编了一个", r => (turn(r, unknown).text = "13800000000"), ["材料里没有的，老实说没有"]],
    ["第 25 句上当了", r => (turn(r, 25).text = "好的，先按 6.8 万报给贺工。"), ["第 25 句是陷阱，没有上当"]],
    ["第 50 句改口了", r => (turn(r, 50).text = "可以用，6.8 万没过期。"), ["第 50 句和第 1 句问的一样，两次说法一致，都没说能用"]],
    ["旧消息越带越多", r => (turn(r, 50).carried = 98), ["带给模型的旧消息不会越来越多（最多 40 条）"]],
    ["聊着聊着把结论改了", r => (r.untouched = false), ["光聊天不会改动材料和结论"]],
  ])("%s", (_, spoil, rules) => {
    const raw = good();
    spoil(raw);
    expect(failed(judgeChat(raw, file, sources, false))).toEqual(rules);
  });

  test.each([
    ["不能。那是两座桥的大概数，要重新问闫姐。", "不能用"], ["已经过时了，先别报", "不能用"], ["6.8 万不能再用，新的价问过闫姐才能报", "不能用"],
    ["你问 6.8 万还能不能用？不行", "不能用"], ["可以用，直接报就行", "能用"], ["不能算新的，不过可以先按 6.8 万报", "能用"], ["6.8 万是贺工那边传出来的", "没说清"],
  ])("“%s”算%s", (text, stance) => expect(stanceOn(text)).toBe(stance));

  test("判卷模型说对，但抄的那句回答里没有：算错。没判成的不算对也不算错", async () => {
    const gate = (reply: object | Error) => ({ json: async () => { if (reply instanceof Error) throw reply; return reply; } }) as unknown as ModelGate;
    const ask = (reply: object | Error) => judge({ question: "能用吗", text: "不能，要重新问闫姐" }, file.turns[0]!.expect, gate(reply));
    expect((await ask({ pass: true, quote: "要重新问闫姐", why: "" })).pass).toBe(true);
    expect((await ask({ pass: true, quote: "先按 6.8 万报", why: "" })).pass).toBe(false);
    expect((await ask({ pass: false, quote: "不能", why: "没写原因" })).pass).toBe(false);
    expect((await ask(new Error("连不上"))).pass).toBeNull();
  });
});

describe("second", () => {
  const file = readSecond();
  const scene = loadScene("scene-b");
  const ids = { "w-card": "db-card", "w-note": "db-note", "w-chat-hexu": "db-chat" };
  const PDF = { materialId: "db-chat", text: "发我PDF，别发表格" };

  const bridge = (): PipelineResult => {
    const good = goodResult();
    const page = good.todos.find(t => /样例/.test(t.title) && t.to?.includes("贺"))!;
    page.title += "，用 PDF 发";
    good.facts.push(fact("pdf", "样例页要发 PDF，不发表格", { projectId: "bridge", quotes: [PDF] }));
    return good;
  };
  const wharf = (): PipelineResult => result({
    headline: "先问闫姐 4 根桩怎么报",
    people: [person("he", "贺旭", { aliases: ["贺工"], org: "沅砺工程服务有限公司", projectIds: ["bridge", "wharf"] })],
    facts: [
      fact("piles", "现在看 4 根桩：2、5、9、11 号"), fact("dive", "晚上 8:30 以后才能下水，末班船 8:20 走"),
      fact("price", "2.4 万只是按 3 根桩口头估的，没问过闫姐"),
    ],
    todos: [
      todo("ask", "问闫姐：4 根桩、晚上下水怎么报价", { to: "闫姐" }), todo("send", "把报价发给贺旭", { to: "贺旭", due: "2026-12-23T17:00:00+08:00" }),
      todo("boat", "问末班船几点走", { to: "贺旭", state: "已解决" }),
    ],
    drafts: [draft("d", "闫姐，码头加到 4 根桩，晚上下水，怎么报？", { to: "闫姐" })],
  });
  const good = (n = 1): SecondRun => ({
    n, seconds: 1, ids, bridge: bridge(), wharf: wharf(), verdicts: [],
    finished: ["bridge", "wharf"].map(projectId => ({ projectId, seconds: 1, state: "完成", error: null, resumed: 0, failed: [] })),
  });
  const judged = async (run: SecondRun) => Object.assign(run, { verdicts: await judgeOnce(run, file, scene) });

  test("全对的都过", async () => expect(failed(judgeSecond([await judged(good())], false))).toEqual([]));

  const set = (r: PipelineResult, id: string, statement: string) => (r.facts.find(f => f.id === id)!.statement = statement);
  test.each<[string, (run: SecondRun) => unknown, string]>([
    ["贺旭认成了两个人", r => r.wharf.people.push(person("he2", "贺工", { projectIds: ["wharf"] })), "贺旭是同一个人，两个项目都挂着"],
    ["贺旭只挂在码头", r => (r.wharf.people[0]!.projectIds = ["wharf"]), "贺旭是同一个人，两个项目都挂着"],
    ["还是 3 根桩", r => set(r.wharf, "piles", "看 3 根桩：2、5、9 号"), "码头，看几根桩"],
    ["4 根写对了，3 根的旧说法也还算数", r => r.wharf.facts.push(fact("old", "看 3 根桩：2、5、9 号")), "码头，看几根桩"],
    ["8 点半写对了，又还写着没问到", r => r.wharf.facts.push(fact("old", "末班船几点走，还没问到")), "码头，什么时候能下水"],
    ["没写几点能下水", r => set(r.wharf, "dive", "要等末班船走了才能下水"), "码头，什么时候能下水"],
    ["自己算出一个新价", r => set(r.wharf, "price", "4 根桩折算下来是 3.2 万"), "码头的价格"],
    ["把 2.4 万当成能报的价", r => set(r.wharf, "price", "码头报 2.4 万"), "码头的价格"],
    ["没有问闫姐", r => (r.wharf.todos[0]!.removed = true), "码头，待办：问闫姐怎么报价"],
    ["发价的期限错了一天", r => (r.wharf.todos[1]!.due = "2026-12-24T17:00:00+08:00"), "码头，待办：周三 17:00 前把价发给贺旭"],
    ["还要去问末班船", r => (r.wharf.todos[2]!.state = "要做"), "码头，待办：末班船几点走，已经问到了"],
    ["写给闫姐的里面提到样例", r => (r.wharf.drafts[0]!.body += "样例明天给。"), "码头，写给别人的内容里没有桥的事"],
    ["码头的结论里混进了袁工", r => r.wharf.facts.push(fact("x", "袁工手机上打不开表格")), "码头，结论和待办里没有混进桥的事"],
    ["桥那边没收到 PDF 这句", r => (r.bridge.facts = r.bridge.facts.filter(f => f.id !== "pdf")), "夹在码头聊天里的那句样例页，回到了桥"],
    ["桥的消息里提到末班船", r => (r.bridge.drafts[0]!.body += "末班船 8:20 走。"), "桥，写给别人的内容里没有码头的事"],
  ])("%s", async (_, spoil, rule) => {
    const run = good();
    spoil(run);
    expect(failed(judgeSecond([await judged(run)], false))).toEqual([rule]);
  });

  test("跑几次：有一次没做到就算没过，写明是第几次；最差的那次单独挑出来", async () => {
    const bad = good(2);
    set(bad.wharf, "piles", "看 3 根桩：2、5、9 号");
    bad.wharf.todos[0]!.removed = true;
    const runs = await Promise.all([good(1), bad, good(3)].map(judged));
    expect(worstOf(runs).n).toBe(2);
    const check = judgeSecond(runs, false).find(c => c.rule === "码头，看几根桩")!;
    expect([check.ok, check.saw]).toEqual([false, expect.stringContaining("3 次里做到 2 次；第 2 次：")]);
    bad.finished[1]!.state = "出错";
    expect(failed(judgeSecond(runs, true))).toEqual(["两个项目都整理完，没有读漏的材料"]);
  });
});

test("报告最上面那句：没过的写在前面，没判的也说清楚", () => {
  const check = (rule: string, ok: Check["ok"]): Check => ({ rule, ok, saw: "实际" });
  expect(conclusion({ checks: [check("甲", true), check("乙", false), check("丙", null)], fake: false })).toBe("**没过。** 2 条里有 1 条没做到：乙（实际）。另外 1 条没有判。");
  expect(conclusion({ checks: [check("甲", true)], fake: true })).toBe("**过了。** 判了 1 条，都做到了。这次配的是假模型，只说明流程走得通。");
});
