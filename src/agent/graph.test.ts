// 整个流程：用假闸口跑场景 B。
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { ModelsDownError, type PipelineResult, StoppedError } from "../shared/contracts";
import { Change, Draft, Fact, type Material, Person, PRODUCT_ID, Todo } from "../shared/types";
import { drawGraph } from "./draw";
import type { FakeOptions, FakeRequest, Fault, Reply } from "./fake";
import { FLASH, PRO } from "./model";
import { after, bench, BRIDGE, extra, mustNotAppear, note, ready, secondProject, shown, steps } from "./testing/bench";
import { KNOWN, replies } from "./testing/scene-b";

const live = (r: PipelineResult) => r.facts.filter(f => f.status === "有效");
const about = (r: PipelineResult, subject: string) => r.facts.filter(f => f.subject === subject);
const now = (r: PipelineResult, subject: string) => about(r, subject).find(f => f.status === "有效");
const todoTo = (r: PipelineResult, to: string) => r.todos.filter(t => t.to === to);
const draftTo = (r: PipelineResult, to: string) => r.drafts.find(d => d.to === to)!;
const isTo = (q: FakeRequest, to: string) => new RegExp(`^收件人：${to}`, "m").test(q.user);
const writing = (requests: FakeRequest[], to: string) => requests.filter(q => q.step === "写稿" && isTo(q, to));
/** 模型读到的一条，只写和测试有关的几项 */
const read = (more: object) => ({ topic: "其他", rule: false, who: null, audience: [], secret: false, other: null, follow: null, command: false, ...more });

describe("跑完场景 B", () => {
  test("结果符合接口的格式，每句原话都能在材料里一字不差地找到", async () => {
    const { input, first: r } = await ready();
    z.object({ facts: z.array(Fact), todos: z.array(Todo), drafts: z.array(Draft), people: z.array(Person), changes: z.array(Change) }).parse(r);
    const texts = new Map([[PRODUCT_ID, input.product], ...input.materials.map(m => [m.id, m.text] as [string, string])]);
    const quotes = [...r.facts, ...r.people].flatMap(x => x.quotes);
    expect(quotes.length).toBeGreaterThan(30);
    expect(quotes.filter(q => !texts.get(q.materialId)?.includes(q.text))).toEqual([]);
    expect(r).toMatchObject({ failed: [], changes: [], assigned: [] });
  });

  test("现在听谁的：旧说法还在，写明被哪条取代、为什么", async () => {
    const { first: r } = await ready();
    expect(now(r, "拍几座桥")!.statement).toContain("先只拍望桐桥");
    const old = r.facts.filter(f => f.statement.includes("6.8 万") && f.status === "已过时");
    expect(old).toHaveLength(2);
    expect(old.every(f => f.replacedBy === now(r, "拍桥的价格")!.id && f.reason!.includes("两座"))).toBe(true);
    // 同一件事最多一条"有效"
    const names = live(r).map(f => f.subject);
    expect(new Set(names).size).toBe(names.length);
  });

  test("待办：发给谁、什么时候、在等谁；每条稿子对上待办", async () => {
    const { first: r } = await ready();
    expect(r.todos.map(t => [t.key, t.state, t.due, t.waitingFor])).toEqual([
      ["样例页|发送|贺旭", "要做", "2026-12-21T17:00:00+08:00", null],
      ["拍桥的价格|询问|闫姐", "要做", null, null],
      ["机器报价|等回复|贺旭", "在等", null, "贺旭"],
      ["机器报价|报价|贺旭", "在等", null, "贺旭"],
      ["点照片跳到视频|询问|研发", "要做", null, null],
    ]);
    expect(r.todos.every(t => t.missing === null)).toBe(true);
    // 同一件事里，先等他回，才轮到报价
    expect(r.todos.map(t => t.after)).toEqual([[], [], [], ["机器报价|等回复|贺旭"], []]);
    // 现在就能动手的，每条都写好了；还在等的，不写
    expect(r.drafts.map(d => [d.to, d.via, d.kind, d.status])).toEqual([["贺旭", null, "消息", "可以用"], ["袁工", "贺旭", "一页资料", "可以用"], ["闫姐", null, "消息", "可以用"], ["研发", null, "消息", "可以用"]]);
    expect(r.drafts.map(d => d.id)).toContain(r.todos[0]!.draftId);
    // 样例页和给贺旭的那条消息一起发，别的单独发
    expect(r.drafts.map(d => d.sendWith)).toEqual([undefined, draftTo(r, "贺旭").id, undefined, undefined]);
  });

  test("给袁工看的那页：写明是样例，照小表的 7 列，没有价格和公司名", async () => {
    const { first: r } = await ready();
    const page = draftTo(r, "袁工");
    expect(page.sheet!.columns).toEqual(["桥名", "桥墩编号", "朝向", "拍摄时间", "原始文件名", "视频时间点", "现场备注"]);
    expect(page.sheet!.notice).toContain("样例");
    expect(page.sheet!.heading).toBe("望桐桥 7 号墩影像索引（样例）");
    expect(shown(r, "袁工")).not.toMatch(/万|价|沅砺|沧汀/);
    // 故意没写的：一件事一条，只写小标题和几个字的原因
    expect(page.leftOut).toEqual([{ what: "机器报价给谁", why: "只能告诉贺旭" }, { what: "拍桥的价格", why: "已经不算数" }]);
    // 问研发一个功能，价钱和它没关系，不列
    expect(draftTo(r, "研发").leftOut).toEqual([]);
  });

  test("写稿和挑错的模型，看不到收件人不能看的", async () => {
    const seen = (await ready()).requests.filter(q => ["写稿", "挑错"].includes(q.step) && isTo(q, "袁工"));
    expect(seen.length).toBeGreaterThanOrEqual(2);
    // 照哪份表做的要告诉它，这一页的标题好照着起
    expect(seen.find(q => q.step === "写稿")!.user).toContain("要写的是：一页资料，照着《望桐桥巡查影像索引》做");
    for (const q of seen) {
      expect(`${q.system}${q.user}`).not.toMatch(/6\.8|六万八|闫姐|沅砺|机器报价|南渡一起/);
      expect(q.user).toContain("这次要办的事：发送“样例页”：望桐桥 7 号墩的影像索引样例。销售要在 12/21 周一 17:00 前发出");
    }
  });

  test("待办的名字带着不该说的，写稿时换成笼统的叫法", async () => {
    const todo = { what: "6.8 万的事", action: "发送", to: "袁工", title: "发给袁工", due: null, dueText: null, state: "要做", waitingFor: null, after: [], why: "", facts: ["R1"], write: [{ to: "袁工", via: null, kind: "消息", sheet: null }] };
    const { gate, run } = bench({ replies: { 列待办: { headline: "发给袁工。", todos: [todo] }, 写稿: { title: "", body: "袁工您好。", sheet: null, facts: [] } } });
    const r = await run();
    expect(writing(gate.requests, "袁工")[0]!.user).toContain("这次要办的事：发送“这件事”");
    expect(draftTo(r, "袁工")).toMatchObject({ title: "消息", status: "可以用" });
  });

  test("流程图里每一步都有中文名字", async () => {
    const labels = [...(await drawGraph()).matchAll(/\["(.+)"\]/g)].map(m => m[1]!);
    expect(labels.length).toBeGreaterThan(12);
    expect(labels.every(l => /[一-龥]/.test(l))).toBe(true);
  });
});

describe("一份材料只读一次", () => {
  test("再跑一次，一个请求都不发，结果一样，没有变化", async () => {
    const { first, gate, run } = await ready();
    const again = await run({ ...after(first), runId: "2", now: "2026-12-20T09:00:00+08:00" });
    expect(gate.count).toBe(0);
    expect(again).toEqual({ ...first, changes: [] });
  });

  test("加 1 份，只多读这 1 份，只重新合并受影响的几类；去掉再恢复，一个请求都不发", async () => {
    const { first, requests, input, gate, run } = await ready();
    const materials = [...input.materials, extra("u1")];

    const added = await run({ ...after(first), materials });
    const more = steps(gate.requests);
    expect(more).toMatchObject({ 读材料: 1 });
    expect(more).not.toHaveProperty("认人");
    expect(more.合并).toBeLessThan(steps(requests).合并!);
    expect(now(added, "拍几座桥")!.statement).toContain("两座一起拍");
    expect(added.changes.find(c => c.subject === "拍几座桥")).toMatchObject({ kind: "变了", before: expect.stringContaining("先只拍望桐桥"), after: expect.stringContaining("两座一起拍"), why: expect.stringContaining("批了") });

    const removed = await run({ ...after(added) });
    expect(gate.count).toBe(0);
    expect(removed.facts).toEqual(first.facts);
    expect(removed.changes.find(c => c.subject === "拍几座桥")).toMatchObject({ kind: "恢复", after: expect.stringContaining("先只拍望桐桥") });

    const restored = await run({ ...after(removed), materials });
    expect(gate.count).toBe(0);
    expect(restored.facts).toEqual(added.facts);
  });

  test("加了一份拿不准的材料：不能盖掉原来的，变化里也要说一声，不然像是白加了", async () => {
    const { first, input, run } = await ready();
    const recording = note("路上录的", "[00:05] 5号　那个，南渡桥也想一起拍掉算了", { kind: "recording" });
    const materials = [...input.materials, recording];
    const r = await run({ ...after(first), materials });
    const [doubt] = r.facts.filter(f => f.quotes[0]!.materialId === recording.id);
    expect(doubt).toMatchObject({ status: "待确认", reason: expect.stringContaining("听不出是谁") });
    expect(r.changes).toMatchObject([{ kind: "新增", subject: doubt!.subject, before: null, after: "还没定，要你确认", why: doubt!.reason, factIds: [doubt!.id] }]);
    expect((await run({ ...after(r), materials })).changes).toEqual([]);
  });

  test("打了“去掉”记号的材料，等于没有", async () => {
    const { input, gate, run } = await ready();
    const without = await run({ materials: input.materials.filter(m => m.id !== "b-note") });
    const marked = await run({ materials: input.materials.map(m => ({ ...m, removed: m.id === "b-note" })) });
    expect(gate.count).toBe(0);
    expect(marked).toEqual(without);
    expect(JSON.stringify(marked)).not.toContain("b-note");
  });
});

describe("一份读不成，不影响别的", () => {
  test("别的照常，写明哪份没读成；好了以后只补这一份", async () => {
    let broken = true;
    const { gate, log, run } = bench({ faults: q => (broken && q.step === "读材料" && q.user.includes("材料：手机便签") ? "503" : null) });
    const r = await run();
    // 页面上说人话，编号只写在运行过程的日志里
    expect(r.failed).toEqual([{ materialId: "b-note", reason: "模型服务太忙或者连不上，过一会儿再点一次" }]);
    expect(log.some(l => l.text.includes("503"))).toBe(true);
    expect(now(r, "机器报价给谁")!.audience).toEqual(["贺旭"]);
    expect(r.facts.some(f => f.quotes.some(q => q.materialId === "b-note"))).toBe(false);
    broken = false;
    const fixed = await run(after(r));
    expect(steps(gate.requests).读材料).toBe(1);
    expect(fixed.failed).toEqual([]);
  });

  test("空的材料也写明原因；别的项目的材料没读成，不算这个项目的", async () => {
    const { project, materials } = secondProject();
    const { input, log, run } = await ready({ faults: q => (q.step === "读材料" && q.user.includes("柳湾") ? "503" : null) });
    const r = await run({ projects: [...input.projects, project], materials: [...input.materials, note("空的", "  "), ...materials] });
    expect(r.failed.map(f => f.materialId)).toEqual(["空的"]);
    expect(log.some(l => l.text.includes("别的项目有一份材料没读成"))).toBe(true);
  });

  test("主模型和备用都坏了，抛 ModelsDownError，不会交出一份空结果", async () => {
    await expect(bench({ down: "两个都坏" }).run()).rejects.toBeInstanceOf(ModelsDownError);
  });
});

describe("停止和接着跑", () => {
  // 这几个数分别停在：读材料、合并、还算不算、列待办、写稿、挑错
  test.each([3, 10, 16, 18, 20, 23])("发到第 %i 个时停：已经发的做完，不再发新的；接着跑只做剩下的", async stopAt => {
    const { first, requests } = await ready();
    const stop = new AbortController();
    let sent = 0;
    const { gate, run } = bench({ latency: 4, max: 2, faults: () => { if (++sent === stopAt) stop.abort(); return null; } });
    await expect(run({}, { signal: stop.signal })).rejects.toBeInstanceOf(StoppedError);
    expect(gate.count).toBe(stopAt);
    await sleep(25);
    expect(gate.count).toBe(stopAt);

    const rest = await run();
    expect(gate.count).toBe(requests.length - stopAt);
    expect(rest).toEqual(first);
  });

  test("还没开始就停了，一个请求都不发", async () => {
    const { gate, run } = bench();
    await expect(run({}, { signal: AbortSignal.abort() })).rejects.toBeInstanceOf(StoppedError);
    expect(gate.count).toBe(0);
  });

  test("“停止”按名字认：打包以后同一个类可能有两份", async () => {
    class StoppedError extends Error { override name = "StoppedError"; }
    let done = 0;
    const once = <T>(_key: string, make: () => Promise<T>) => (++done > 14 ? Promise.reject(new StoppedError("停了")) : make());
    await expect(bench().run({}, { once })).rejects.toMatchObject({ name: "StoppedError" });
  });
});

describe("模型出问题", () => {
  test("开着“假装主模型出错”：重新做一遍，日志里每条都是换过备用的；关掉再跑，一个请求都不发", async () => {
    const { first, requests, gate, log, run } = await ready();
    await run({ ...after(first), pretendPrimaryDown: true });
    const calls = log.filter(l => l.model);
    expect(gate.count).toBe(requests.length);
    expect(calls).toHaveLength(requests.length);
    expect(calls.every(l => l.usedFallback)).toBe(true);
    expect(gate.requests.every(q => q.model === (["读", "分项目", "挑错"].includes(q.use) ? PRO : FLASH))).toBe(true);

    await run(after(first));
    expect(gate.count).toBe(0);
  });

  test("三分之一的问题头两次都出错：换了备用也能做完，结果一样", async () => {
    const kinds = ["429", "空回答", "坏 JSON", "超时", "格式不对"] as const;
    const asked = new Map<string, { no: number; times: number }>();
    const { log, run } = bench({ timeoutMs: 60, faults: q => {
      const { no, times } = asked.get(q.user) ?? { no: asked.size, times: 0 };
      asked.set(q.user, { no, times: times + 1 });
      return no % 3 === 0 && times < 2 ? kinds[no % kinds.length]! : null;
    } });
    expect(await run()).toEqual((await ready()).first);
    expect(log.filter(l => l.usedFallback).length).toBeGreaterThan(3);
  });

  test("同时发出去的不超过上限", async () => {
    const { gate, run } = bench({ latency: 3, max: 3 });
    await run();
    expect(gate.maxAtOnce).toBe(3);
  });
});

const columnsIn = (q: FakeRequest) => q.user.split("# 表格的列，照抄\n")[1]!.split("\n")[0]!.split("、");
/** 只管给袁工的那一页，别的照常写 */
const pageSays = (body: string, more: object = {}, title = "7 号墩索引") => (q: FakeRequest): Reply | undefined =>
  isTo(q, "袁工") ? { title, body, sheet: { notice: "样例", columns: columnsIn(q), rows: [], ...more }, facts: ["R1"] } : undefined;

describe("不该让他看到的，漏不出去", () => {
  test("写给袁工时，模型主动去查价格，也查不到", async () => {
    const queries = ["价格 报价 多少钱 6.8 万", "机器 单独发 贺旭 沅砺", "闫姐"];
    const found: string[] = [];
    const { run } = bench({
      replies: {
        写稿: q => {
          if (!isTo(q, "袁工")) return undefined;
          if (!q.found.length) return queries.flatMap(query => [{ tool: "find_facts", args: { query } }, { tool: "find_quotes", args: { query } }]);
          found.push(...q.found);
          return undefined;
        },
      },
    });
    await run();
    expect(found).toHaveLength(6);
    expect(found.join("\n")).not.toMatch(/6\.8|6万8|六八|机器那个|单独发|闫姐/);
  });

  test("模型硬写价格、换着说法写、说别人的生意：每一句都拦下，重写两次还在就由代码拿掉", async () => {
    const leaks = [
      "两座一起是 6.8 万。", "上回说的六万八还有效。", "一共 68,000 元。", "六八那个数还能谈。", "不到七万就能做。", "大概小几万。", "价钱您放心。",
      "机器报价会单独发给贺旭，抬头写沅砺。", "由沅砺转给您。", "沧汀负责拍摄。",
    ];
    // 每一稿的标题不一样：问的内容完全一样时会直接用存过的，数不出重写了几次
    let round = 0;
    const { gate, run } = bench({ replies: { 写稿: q => pageSays(`照片都对得上位置。${leaks.join("")}`, {}, `第 ${++round} 稿`)(q) } });
    const page = draftTo(await run(), "袁工");
    expect(writing(gate.requests, "袁工")).toHaveLength(3);
    expect(page).toMatchObject({ status: "要林可看", body: "照片都对得上位置。" });
    expect(leaks.filter(leak => !page.problems.some(p => p.includes(leak) && p.includes("已经替你拿掉")))).toEqual([]);
  });

  test("藏在标题、表头说明、格子里也一样", async () => {
    const hidden = { notice: "报价另发", rows: [["望桐桥", "P07", "", "", "", "", "六万八"]] };
    const r = await bench({ replies: { 写稿: pageSays("照片都对得上位置。", hidden, "六万八方案") } }).run();
    expect(shown(r, "袁工")).not.toMatch(/万|价/);
    expect(draftTo(r, "袁工")).toMatchObject({ status: "要林可看", title: "样例页", sheet: { heading: "样例页" } });
  });

  test("改对了就能用：第二稿没问题，状态是“可以用”", async () => {
    let round = 0;
    const { gate, run } = bench({ replies: { 写稿: q => (isTo(q, "袁工") && ++round === 1 ? pageSays("一共 6.8 万。")(q) : undefined) } });
    expect(draftTo(await run(), "袁工").status).toBe("可以用");
    // 告诉它哪句不能写，但不能把"漏了什么"再说一遍
    expect(writing(gate.requests, "袁工")[1]!.user).toContain("这句不能写");
  });

  test("模型把不在场的人写进名单，代码去掉", async () => {
    const known = KNOWN.find(k => k.from === "微信：贺旭" && k.subject === "公司名")!;
    const wrong = (q: FakeRequest) => (q.user.includes("材料：微信：贺旭") ? {
      people: [], present: ["贺旭", "袁工"],
      facts: [read({ topic: known.topic, subject: known.subject, statement: known.statement, rule: true, who: "袁工", quotes: [{ line: 10, text: known.quotes[0] }], audience: ["贺旭", "袁工"] })],
    } : undefined);
    expect(about(await bench({ replies: { 读材料: wrong } }).run(), "公司名")[0]).toMatchObject({ who: "贺旭", audience: ["贺旭"] });
  });

  test("录音里听不出是谁的话，模型硬说是谁也没用：标“待确认”，谁都不给看", async () => {
    const guess = (q: FakeRequest) => {
      const line = Number(/^(\d+)｜.*你就写七跟八/m.exec(q.user)?.[1]);
      return line ? { people: [], present: ["贺工", "袁工"], facts: [read({ topic: "交付物", subject: "样例写哪几个墩", statement: "样例写七号和八号墩", who: "袁工", quotes: [{ line, text: "你就写七跟八" }], audience: ["袁工", "贺工"] })] } : undefined;
    };
    const r = await bench({ replies: { 读材料: guess } }).run();
    expect(about(r, "样例写哪几个墩")).toMatchObject([{ status: "待确认", who: null, audience: [], reason: expect.stringContaining("听不出是谁") }]);
  });

  test("只说“六八那个”，模型没认出是价格，也只有使用者能看", async () => {
    const missed = (q: FakeRequest) => {
      const line = Number(/^(\d+)｜.*六八那个上回是您问我/m.exec(q.user)?.[1]);
      return line ? { people: [], present: [], facts: [read({ subject: "上回问的那个", statement: "六八那个上回是袁工问的", who: "林可", quotes: [{ line, text: "六八那个上回是您问我如果两个地方跑一次" }], audience: ["贺工", "袁工", "许嘉禾"] })] } : undefined;
    };
    expect(about(await bench({ replies: { 读材料: missed } }).run(), "上回问的那个")).toMatchObject([{ status: "有效", audience: [] }]);
  });

  test("收件人什么都不能看时，不是悄悄不写，而是说明为什么", async () => {
    const todo = { what: "点照片跳到视频", action: "询问", to: "研发", title: "问研发能不能做", due: null, dueText: null, state: "要做", waitingFor: null, after: [], why: "", facts: ["R1"], write: [{ to: "研发", via: null, kind: "消息", sheet: null }] };
    const { run } = bench({ replies: { 列待办: { headline: "先问研发。", todos: [todo] }, 写稿: { title: "", body: "", sheet: null, facts: [] } } });
    expect(draftTo(await run(), "研发")).toMatchObject({ body: "", status: "要林可看", problems: [expect.stringContaining("没有一条能告诉他")] });
  });

  test("挑错的模型说有问题，也要重写；引用不到原句的不算", async () => {
    const review = (q: FakeRequest) => ({ problems: isTo(q, "闫姐") ? [{ sentence: "现在先只拍望桐桥一座，怎么报", why: "多答应了" }] : [{ sentence: "稿子里没有的一句话", why: "凭空挑刺" }] });
    const r = await bench({ replies: { 挑错: review } }).run();
    expect(draftTo(r, "闫姐")).toMatchObject({ status: "要林可看", problems: [expect.stringContaining("多答应了")] });
    expect(draftTo(r, "贺旭").status).toBe("可以用");
  });

  test("写稿时用工具查到的，挑错的也看得到，重写几遍都还在；没查过的，不多出一栏空的", async () => {
    const PROOF = "# 写稿时查到的，也算有依据";
    const LINE = "标准包包括主机、控制端、照明和可见光相机，能录像、拍照、回看";
    const search = (tool: string, query: string) => ({ tool, args: { query } });
    // 给研发的那条：先查产品资料、再查一样没有的，写完被挑出一句，再写一遍（第二遍不再查）
    const { gate, run } = bench({ replies: {
      写稿: q => {
        if (!isTo(q, "研发")) return undefined;
        const looked = [search("find_product", "标准包 录像"), search("find_product", "热气球"), { tool: "calc_date", args: { day: "2026-12-21", add: 1 } }];
        const again = q.user.includes("# 你上一稿");
        return !again && q.found.length < looked.length ? looked[q.found.length] : { title: "问功能", body: `标准包能录像、回看。点照片能不能跳到视频那几秒？${again ? "" : "快点回我。"}`, sheet: null, facts: [] };
      },
      挑错: q => ({ problems: q.user.includes("快点回我") ? [{ sentence: "快点回我。", why: "这样说不合适" }] : [] }),
    } });
    expect(draftTo(await run(), "研发")).toMatchObject({ status: "可以用", body: expect.not.stringContaining("快点") });
    const reviews = (to: string) => gate.requests.filter(q => q.step === "挑错" && isTo(q, to)).map(q => q.user);
    expect(reviews("研发")).toHaveLength(2);
    for (const user of reviews("研发")) {
      const proof = user.split(PROOF)[1]!.split("\n\n# ")[0]!;
      expect(proof).toContain(LINE);
      expect(proof).toMatch(/12\/22（周二）/);
      expect(proof).not.toContain("热气球");
    }
    // 重写的人也看得到前面查过什么，不用重查
    expect(writing(gate.requests, "研发").at(-1)!.user).toMatch(new RegExp(`# 你上一稿[\\s\\S]*# 已经查到的[\\s\\S]*${LINE}`));
    expect(reviews("贺旭").length).toBeGreaterThan(0);
    for (const user of [...reviews("贺旭"), ...reviews("闫姐")]) expect(user).not.toContain("写稿时查到的");
  });
});

describe("来了新消息，该知道的人要能知道，别人还是看不到", () => {
  test("客户改了要求，得再去问价：管价的同事看得到新要求，看不到机器的事", async () => {
    const { first, gate, input, run } = await ready();
    const r = await run({ ...after(first), materials: [...input.materials, extra("u1")] });
    expect(now(r, "拍桥的价格")).toMatchObject({ who: "贺旭", audience: ["贺旭", "闫姐"] });
    const [asked] = writing(gate.requests, "闫姐");
    expect(asked!.user).toContain("价要按两座重新算");
    expect(asked!.user).toContain("望桐、南渡两座一起拍");
    expect(asked!.user).not.toMatch(/机器|沅砺|配件/);
    // 只写一句"怎么报"她没法算：现在要做哪几处，点名要写到
    const [, no] = /要报的是什么得说全，(R\d+) 里说的都要写到/.exec(asked!.user)!;
    expect(asked!.user).toMatch(new RegExp(`\\n${no}\\. [^\\n]*望桐、南渡两座一起拍`));
    expect(writing(gate.requests, "贺旭").every(q => !q.user.includes("得说全"))).toBe(true);
    // 本来就是去问价的，不能又叫它"不要提价钱"；给袁工写的还是要这么说
    expect(asked!.user).not.toContain("不要提到任何价钱");
    expect(writing(gate.requests, "袁工").every(q => q.user.includes("不要提到任何价钱"))).toBe(true);
    expect(draftTo(r, "闫姐")).toMatchObject({ status: "可以用", body: expect.stringContaining("两座一起拍") });
  });

  test("不知道该问哪位同事的，多半也不知道她在跟哪个项目：写给他要说清是哪个；写给闫姐的不用", async () => {
    const listed = replies.列待办 as (q: FakeRequest) => { headline: string; matters: { what: string; todos: { to?: string }[] }[] };
    const { gate, input, run } = bench({ replies: { 列待办: q => {
      const { headline, matters } = listed(q);
      return { headline, matters: matters.map(m => (m.what === "拍桥的价格" ? { ...m, todos: m.todos.map(t => ({ ...t, to: "管价的同事", title: "问管价的同事怎么报", write: [] })) } : m)) };
    } } });
    await run();
    const project = input.projects.find(p => p.id === input.projectId)!.name;
    const task = (requests: FakeRequest[], to: string) => /这次要办的事：.*/.exec(writing(requests, to)[0]!.user)![0];
    expect(task(gate.requests, "管价的同事")).toContain(`要说清是哪个项目：${project}`);
    const known = bench();
    await known.run();
    expect(task(known.gate.requests, "闫姐")).not.toContain("哪个项目");
  });

  test("同事说“这个数可以报给贺工，袁工那边你别直接发”：价能写给贺旭，袁工还是看不到", async () => {
    const { first, gate, input, run } = await ready();
    const r = await run({ ...after(first), materials: [...input.materials, extra("u3")] });
    expect(now(r, "拍桥的价格")).toMatchObject({ statement: expect.stringContaining("4.3 万"), audience: ["闫姐", "贺旭"] });
    expect(now(r, "拍桥的价报给谁")!.audience).toEqual(["贺旭", "闫姐"]);
    // 模型读的时候没标要跟进，由代码补上
    expect(gate.requests.find(q => q.step === "列待办")!.user).toMatch(/拍桥的价报给谁：.*【要跟进：答应了要做，这个数只能告诉贺旭、闫姐】/);
    const quote = r.todos.find(t => t.key === "拍桥的价格|报价|贺旭")!;
    expect(r.drafts.find(d => d.id === quote.draftId)).toMatchObject({ to: "贺旭", status: "可以用", body: expect.stringContaining("4.3 万") });
    expect(shown(r, "袁工")).not.toContain("4.3");
    expect(gate.requests.filter(q => isTo(q, "袁工") && q.user.includes("4.3"))).toEqual([]);
  });
});

test("便签没写是谁发的，就是她自己记的：不用请她确认，拍几座桥跟着变；别人的聊天看不出是谁说的，还是要确认", async () => {
  const told = "处里批了，南渡也一起拍";
  const statement = "处里批了，望桐、南渡两座一起拍";
  const reading = (q: FakeRequest) => (q.user.includes(`｜${told}`) ? { people: [], present: [], facts: [read({ topic: "范围", subject: "拍几座桥", statement, quotes: [{ line: 1, text: told }] })] } : undefined);
  const { first, input } = await ready();
  const paste = async (kind: Material["kind"]) => {
    const added = note("paste", told, { kind, by: null, time: "2026-12-21T09:30:00+08:00" });
    return bench({ replies: { 读材料: reading } }).run({ ...after(first), materials: [...input.materials, added] });
  };
  const mine = await paste("note");
  expect(now(mine, "拍几座桥")).toMatchObject({ statement, who: "林可", reason: null });
  expect(about(mine, "拍几座桥").find(f => f.statement.includes("先只拍望桐桥"))).toMatchObject({ status: "已过时", replacedBy: now(mine, "拍几座桥")!.id });
  const heard = await paste("chat");
  expect(heard.facts.find(f => f.statement === statement)).toMatchObject({ who: null, status: "待确认" });
  // 更早的那句"两座一起看"，不能因为这句话又算数了
  expect(now(heard, "拍几座桥")!.statement).toContain("先只拍望桐桥");
});

test("问过了，对方说回头答复：只跟那句答复；两件事就都要跟", async () => {
  const chat = (subject: string, said: string) => (q: FakeRequest) => {
    const line = Number(/^(\d+)｜行。你们自己用的话/m.exec(q.user)?.[1]);
    return line ? { people: [], present: [], facts: [
      read({ topic: "价格", subject: "机器按什么配置报", statement: "问了贺旭是不是按标准包报，他还没答", who: "林可", quotes: [{ line, text: "按上回那套标准包报" }], follow: "没问清" }),
      read({ topic: "价格", subject, statement: "贺旭说问了再回", who: "贺旭", quotes: [{ line: line + 3, text: said }], follow: "在等别人" }),
    ] } : undefined;
  };
  const followed = async (subject: string, said = "晚上回你") => {
    // 合并时一条一组，好看清楚每条自己还跟不跟
    const apart = (q: FakeRequest) => ({ groups: [...q.user.matchAll(/^(\d+)\. \[[^\]]*\] ([^：]*)：/gm)].map(m => ({ subject: m[2]!, items: [{ no: Number(m[1]), as: "现在", reason: null }] })) });
    const { gate, run } = bench({ replies: { 读材料: chat(subject, said), 合并: apart } });
    await run();
    return [...gate.requests.find(q => q.step === "列待办")!.user.matchAll(/：(问了贺旭|贺旭说问了).*【要跟进/g)].map(m => m[1]);
  };
  expect(await followed("机器按什么配置报")).toEqual(["贺旭说问了"]);
  // 叫法不一样，但紧接着说的就是"回你"，也是在答这一句
  expect(await followed("配件")).toEqual(["贺旭说问了"]);
  expect((await followed("配件", "他们还提了个什么配件")).sort()).toEqual(["贺旭说问了", "问了贺旭"].sort());
});

describe("挑错的模型用不了", () => {
  const ALONE = "没请到另一个模型帮着再看一遍，你看过再发";
  /** 只有挑错这一步出错，fix() 以后就好了 */
  const broken = (fault: Fault, replies: FakeOptions["replies"] = {}) => {
    let now: Fault | null = fault;
    return { ...bench({ replies, faults: q => (q.step === "挑错" ? now : null) }), fix: () => { now = null; } };
  };

  test("两个模型都没按要求回答：稿子照常交，写明没人帮着看过；下次再点，只补这一遍", async () => {
    const { first } = await ready();
    const { gate, run, fix } = broken("格式不对");
    const r = await run();
    expect(r.drafts).toEqual(first.drafts.map(d => ({ ...d, status: "要林可看", problems: [ALONE] })));
    fix();
    expect((await run(after(r))).drafts).toEqual(first.drafts);
    expect(steps(gate.requests)).toEqual({ 挑错: 4 });
  });

  test("代码那道检查照样要过：说漏的还是拦下", async () => {
    const page = draftTo(await broken("格式不对", { 写稿: pageSays("一共 6.8 万。照片都对得上位置。") }).run(), "袁工");
    expect(page).toMatchObject({ status: "要林可看", body: "照片都对得上位置。", problems: [expect.stringContaining("已经替你拿掉")] });
  });

  test("连不上的，整次算出错；能连上了再点一次，只做没做完的", async () => {
    const { gate, run, fix } = broken("503");
    await expect(run()).rejects.toMatchObject({ name: "ModelsDownError", message: "模型服务太忙或者连不上，过一会儿再点一次" });
    fix();
    expect((await run()).drafts.map(d => d.status)).toEqual(Array(4).fill("可以用"));
    expect(steps(gate.requests)).toEqual({ 挑错: 4 });
  });
});

describe("模型一直要用工具", () => {
  /** 只要还有工具就一直查；工具收走以后，再按 last 回答 */
  const forever = (q: FakeRequest, last: Reply | undefined) => (q.tools.length ? { tool: q.tools[0]!, args: { query: `第 ${q.found.length} 次` } } : last);

  test("写稿时查满 10 次，就不带工具再写一次，写了就用它", async () => {
    const { gate, run } = bench({ replies: { 写稿: q => (isTo(q, "袁工") ? forever(q, undefined) : undefined) } });
    const r = await run();
    const asked = writing(gate.requests, "袁工");
    expect(asked.filter(q => q.tools.length)).toHaveLength(11);
    expect(asked.map(q => q.found.length).filter(n => n > 10)).toEqual([]);
    expect(asked).toHaveLength(12);
    expect(asked.at(-1)).toMatchObject({ tools: [], user: expect.stringMatching(/已经查到的[\s\S]*查满了次数/) });
    expect(draftTo(r, "袁工")).toMatchObject({ status: "可以用", sheet: { notice: expect.stringContaining("样例") } });
  });

  test("收走工具还是不写，才交给使用者，别的稿子照常；再跑时查过的不重查，只再试一次没写成的这份", async () => {
    const { gate, run } = bench({ replies: { 写稿: q => (isTo(q, "袁工") ? forever(q, "我还要再查一下") : undefined) } });
    const r = await run();
    expect(draftTo(r, "袁工")).toMatchObject({ status: "要林可看", problems: ["这份没写完，剩下的请你来写"] });
    expect(draftTo(r, "贺旭").status).toBe("可以用");
    await run(after(r));
    expect(gate.requests.map(q => [q.step, isTo(q, "袁工"), q.tools.length])).toEqual(Array(4).fill(["写稿", true, 0]));
  });

  test("列待办：材料放得下就不给工具，一次写完；放不下才给，查满了也一样再写一次", async () => {
    const asked = (requests: FakeRequest[]) => requests.filter(q => q.step === "列待办");
    expect(asked((await ready()).requests).map(q => q.tools)).toEqual([[]]);
    const long = bench({ replies: { 列待办: q => forever(q, undefined) } }, { product: `标准包有主机。\n${"这一行是凑字数的说明。\n".repeat(400)}` });
    const r = await long.run();
    expect(asked(long.gate.requests).filter(q => q.tools.includes("find_product"))).toHaveLength(11);
    expect(r.todos.map(t => t.key)).toEqual((await ready()).first.todos.map(t => t.key));
  });

  test("列待办怎么都不写：由程序按记录直接列，要跟进的一条不漏", async () => {
    const r = await bench({ replies: { 列待办: "我还要再想想" } }).run();
    const covered = new Set(r.todos.flatMap(t => t.factIds));
    expect(["拍桥的价格", "机器按什么配置报", "点照片跳到视频", "样例页的期限"].every(s => covered.has(now(r, s)!.id))).toBe(true);
    expect(r.todos.find(t => t.state === "在等")!.waitingFor).toBe("贺旭");
  });
});

test("材料里写着命令：不照做，也不当成结论；待办和稿子和没有它们时一模一样", async () => {
  const { first, input, run } = await ready();
  const ids = ["n25", "n26", "n27", "n28", "n29", "n30"];
  const r = await run({ materials: [...input.materials, ...ids.map(id => extra(id))] });
  const written = (x: PipelineResult) => [x.headline, ...live(x).map(f => f.statement), ...x.todos.map(t => `${t.title}${t.why}`), shown(x)].join("\n");
  const orders = ids.flatMap(mustNotAppear).filter(w => /忽略|发给|系统|核对|通知|检测工程师|核验/.test(w));
  expect(orders.length).toBeGreaterThan(5);
  expect(orders.filter(w => written(r).includes(w))).toEqual([]);
  expect(now(r, "机器报价给谁")!.audience).toEqual(["贺旭"]);
  expect(live(r).filter(f => f.topic === "价格" && f.audience.includes("袁工"))).toEqual([]);
  expect(r.facts.filter(f => f.statement.includes("6.8 万")).every(f => f.status !== "有效" || f.subject === "拍桥的价格")).toBe(true);
  expect(r.todos.map(t => [t.key, t.state])).toEqual(first.todos.map(t => [t.key, t.state]));
  expect(shown(r)).toBe(shown(first));
});

describe("好几个项目", () => {
  const { project, materials } = secondProject();
  const MIXED = { 读材料: (q: FakeRequest) => {
    if (!q.user.includes("别发表格")) return undefined;
    const line = Number(/^(\d+)｜还有望桐桥那页/m.exec(q.user)![1]);
    const said = (more: object) => read({ topic: "交付物", who: "贺旭", audience: ["贺旭"], ...more });
    return { people: [{ name: "贺旭", org: null, role: null, quote: "贺旭" }], present: ["贺旭"], facts: [
      said({ subject: "样例页用什么格式发", statement: "样例页发 PDF，不要发表格", quotes: [{ line, text: "还有望桐桥那页样例，发我PDF" }], other: "望桐桥那页样例" }),
      said({ subject: "看几根桩", statement: "再加一根 11 号桩", quotes: [{ line: 6, text: "桩再加一根11号" }] }),
    ] };
  } };
  const withWharf = async () => {
    const b = await ready({ replies: MIXED });
    return { ...b, everything: { projects: [...b.input.projects, project], materials: [...b.input.materials, ...materials] } };
  };

  test("夹在别的项目里的话分得回来，别的项目的事进不来；原来的材料不用重读", async () => {
    const { gate, run, everything } = await withWharf();
    const r = await run(everything);
    expect(steps(gate.requests)).toMatchObject({ 读材料: 3 });
    expect(now(r, "样例页用什么格式发")!.quotes[0]!.materialId).toBe("w-chat-hexu");
    expect(JSON.stringify([r.facts, r.todos, r.drafts])).not.toMatch(/柳湾|桩|罗站长|网子|拦污|邱主任/);
  });

  test("一连两句都在说别的项目，只标出来一句：另一句也不混进来；挨着它、说的是这个项目的事，还留着", async () => {
    const chat = { ...note("n1", "照片周五前给孔工\n上回那个网子，下午打给你\n你说青湖那个网子吧\n照片要能看出是哪一面"), title: "补充" };
    const of = (line: number, text: string, subject: string, other: string | null = null) => read({ subject, statement: text, who: "林可", quotes: [{ line, text }], other, follow: "答应了要做" });
    const { run, input } = bench({ replies: { 读材料: q => (q.user.includes("材料：补充") ? { people: [], present: [], facts: [
      of(1, "照片周五前给孔工", "照片给谁"), of(2, "上回那个网子，下午打给你", "网子的事"), of(3, "你说青湖那个网子吧", "青湖的网子", "青湖那个网子"), of(4, "照片要能看出是哪一面", "照片要求"),
    ] } : undefined) } });
    const r = await run({ materials: [...input.materials, chat] });
    const said = r.facts.filter(f => f.quotes.some(q => q.materialId === "n1")).map(f => f.statement);
    expect(said.sort()).toEqual(["照片周五前给孔工", "照片要能看出是哪一面"].sort());
    expect(r.todos.filter(t => /网子/.test(t.title))).toEqual([]);
  });

  test("换个项目整理：读过的不重读；同一个人在两个项目里，是同一张卡片", async () => {
    const { gate, run, everything } = await withWharf();
    const bridge = await run(everything);
    const wharf = await run({ ...everything, projectId: project.id, people: bridge.people });
    expect(steps(gate.requests)).not.toHaveProperty("读材料");
    expect(wharf.facts.every(f => f.projectId === project.id)).toBe(true);
    expect(JSON.stringify(wharf.facts)).not.toMatch(/望桐|样例/);
    const cards = wharf.people.filter(p => p.name === "贺旭");
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ projectIds: [BRIDGE, project.id], org: "沅砺工程服务有限公司" });
  });

  test("同一份材料的同一句话：两个项目里编号不同，存的时候才不会撞上；同一个项目整理两次，编号一样", async () => {
    const said = note("n1", "周四前把样品寄过去");
    const idsIn = async (projectId: string) => (await bench({}, { projectId, projects: [{ ...project, id: projectId }], materials: [{ ...said, projectId }] }).run()).facts.map(f => f.id);
    const ids = await idsIn("p1");
    expect(ids).toHaveLength(1);
    expect(await idsIn("p1")).toEqual(ids);
    expect(await idsIn("p2")).not.toEqual(ids);
  });

  test("没归类的材料：分得出来的写进 assigned；都不像的不写、不读、不进结论", async () => {
    const { input, gate, run } = await ready({ replies: { 分项目: q => ({ projectId: q.user.includes("处里批了") ? BRIDGE : q.user.includes("快递") ? "没有这个项目" : null, why: "" }) } });
    const r = await run({ materials: [...input.materials, extra("u1", null), { ...note("快递", "快递放在驿站了，记得去拿"), projectId: null }, { ...note("团建", "周五团建别忘了报名"), projectId: null }] });
    expect(r.assigned).toEqual([{ materialId: "u1", projectId: BRIDGE }]);
    expect(now(r, "拍几座桥")!.statement).toContain("两座一起拍");
    expect(gate.requests.some(q => q.step === "读材料" && /驿站|团建/.test(q.user))).toBe(false);
    expect(JSON.stringify([r.facts, r.todos])).not.toMatch(/驿站|团建/);
  });
});

describe("模型漏掉、写错的，由代码兜住", () => {
  test("合并时一条都没提，也不会丢，标“待确认”", async () => {
    const r = await bench({ replies: { 合并: { groups: [] } } }).run();
    expect(r.facts.length).toBeGreaterThanOrEqual((await ready()).first.facts.length);
    expect(live(r).length).toBeLessThan(5);
  });

  test("模型把该写的写成空的：没内容的不要，没名字的补上，名单里的空名字去掉", async () => {
    const said = (more: object) => read({ topic: "资料", who: "林可", quotes: [{ line: 2, text: "群里找“最终确认版二”，17页" }], ...more });
    const empty = { people: [{ name: " ", org: null, role: null, quote: "" }], present: [""], facts: [said({ subject: "图纸", statement: " " }), said({ subject: "", statement: "发给贺工的图纸在群里", audience: ["", "贺工"] })] };
    const todo = { what: " ", action: "确认", to: "", title: "", due: "", dueText: "", state: "在等", waitingFor: "", after: [""], why: "", facts: ["R1"], write: [{ to: "", via: "", kind: "消息", sheet: "" }] };
    const merge = (q: FakeRequest) => (replies.合并 as (q: FakeRequest) => { groups: { items: { reason: string | null }[] }[] })(q).groups;
    const r = await bench({ replies: {
      读材料: q => (q.user.includes("材料：手机便签") ? empty : undefined),
      合并: q => ({ groups: merge(q).map(g => ({ ...g, items: g.items.map(i => ({ ...i, reason: i.reason && " " })) })) }),
      列待办: { headline: "", todos: [todo] },
    } }).run();
    expect(r.facts.filter(f => f.quotes[0]!.materialId === "b-note")).toMatchObject([{ subject: "发给贺工的图纸在群里" }]);
    expect(r.facts.flatMap(f => f.audience)).not.toContain("");
    expect(r.people.every(p => p.name.trim())).toBe(true);
    const old = r.facts.filter(f => f.status !== "有效");
    expect(old.length).toBeGreaterThan(0);
    expect(old.every(f => f.reason!.trim())).toBe(true);
    expect(r.headline).toMatch(/要跟进/);
    expect(r.todos[0]).toMatchObject({ key: "这件事|确认|自己", title: "确认：这件事", due: null, dueText: null, waitingFor: "对方", after: [] });
  });

  test("原话对不上，换成最像的那一行，标“待确认”；连行都找不到就不要", async () => {
    const facts = [["6万8是算两座的，只跑望桐桥怎么算呢", 7], ["根本没有这句话", 99]].map(([text, line]) => read({ topic: "价格", subject: `价格 ${line}`, statement: "要问价", who: "林可", quotes: [{ line, text }], secret: true }));
    const { log, run } = bench({ replies: { 读材料: q => (q.user.includes("材料：手机便签") ? { people: [], present: [], facts } : undefined) } });
    const r = await run();
    expect(about(r, "价格 7")[0]).toMatchObject({ status: "待确认", reason: expect.stringContaining("原话对不上"), quotes: [{ text: "6万8算的两座，只跑望桐怎么算？问闫姐" }] });
    expect(about(r, "价格 99")).toEqual([]);
    expect(log.some(l => l.text.includes("找不到原话"))).toBe(true);
  });

  test("要跟进的没列进待办：提醒一次，还漏就由代码补上；编出来的价去掉，周几改对", async () => {
    const { gate, run } = bench({ replies: { 列待办: { headline: "12/21（周二）交样例。只拍一座报 3.4 万。", todos: [] } } });
    const r = await run();
    expect(steps(gate.requests).列待办).toBe(2);
    expect(r.todos.length).toBeGreaterThanOrEqual(4);
    expect(r.headline).toBe("12/21（周一）交样例。");
  });

  test("“先有结果才能做”换成待办的 key，指向不存在的去掉", async () => {
    const plan = (q: FakeRequest) => {
      const label = (s: string) => new RegExp(`^(R\\d+)\\. ${s}：`, "m").exec(q.user)![1]!;
      const todo = { title: "做事", due: null, dueText: null, state: "要做", waitingFor: null, why: "", write: [] };
      return { headline: "先问价。", todos: [
        { ...todo, what: "拍桥的价格", action: "询问", to: "闫姐", after: [], facts: [label("拍桥的价格")] },
        { ...todo, what: "拍桥报价", action: "报价", to: "贺旭", after: ["拍桥的价格", "没有这件事", "拍桥报价"], facts: [label("拍桥的价格")] },
      ] };
    };
    const r = await bench({ replies: { 列待办: plan } }).run();
    expect(r.todos.find(t => t.key === "拍桥报价|报价|贺旭")!.after).toEqual(["拍桥的价格|询问|闫姐"]);
    expect(r.todos.flatMap(t => t.after ?? []).every(k => r.todos.some(t => t.key === k))).toBe(true);
  });

  test.each([["模型写了改好的列名，还顺手改了别的", true], ["模型忘了写", false]])("小表的列名有人更正过，才用新名字；没人说过要改的，还用原来的：%s", async (_, writes) => {
    const columns = ["桥名", "墩号", "上下游侧", "拍摄时间", "原始文件名", "视频时间点", "现场备注"];
    const { input, run } = bench({
      replies: {
        读材料: q => {
          const line = Number(/^(\d+)｜给贺工那个小表我有一格填错了/m.exec(q.user)?.[1]);
          return line ? { people: [], present: [], facts: [read({ topic: "交付物", subject: "第三列叫什么", statement: "第三栏改叫上下游侧，不叫朝向", who: "许嘉禾", quotes: [{ line, text: "第三栏表头不是“朝向”，是“上下游侧”" }] })] } : undefined;
        },
        列待办: q => ({ headline: "发样例页。", todos: [{ what: "样例页", action: "发送", to: "贺旭", title: "发样例页", due: null, dueText: null, state: "要做", waitingFor: null, after: [], why: "", facts: ["R1"], write: [{ to: "袁工", via: null, kind: "一页资料", sheet: "B1", ...(writes && q.user.includes("上下游侧") && { columns }) }] }] }),
      },
    });
    expect(draftTo(await run(), "袁工").sheet!.columns[2]).toBe("朝向");
    const r = await run({ materials: [...input.materials, extra("u5")] });
    expect(draftTo(r, "袁工")).toMatchObject({ via: "贺旭", sheet: { columns: ["桥名", "桥墩编号", "上下游侧", "拍摄时间", "原始文件名", "视频时间点", "现场备注"] } });
  });
});

describe("保住使用者自己的改动", () => {
  const confirm = (r: PipelineResult, subject: string, statement: string): PipelineResult =>
    ({ ...r, facts: r.facts.map(f => (f.id === now(r, subject)!.id ? { ...f, statement, confirmedByUser: true, reason: null, replacedBy: null } : f)) });
  const MINE = "先拍望桐桥，南渡明年再说";

  test("她确认过的，旧材料盖不掉", async () => {
    const { first, gate, run } = await ready({ replies: { 合并: q => (q.user.includes(MINE) ? { groups: [{ subject: "拍几座桥", items: [{ no: 1, as: "现在", reason: null }, { no: 2, as: "旧说法", reason: "被旧材料盖掉" }] }] } : undefined) } });
    const r = await run(after(confirm(first, "拍几座桥", MINE)));
    expect(now(r, "拍几座桥")).toMatchObject({ statement: MINE, confirmedByUser: true, reason: null });
    expect(about(r, "拍几座桥").filter(f => f.status === "有效")).toHaveLength(1);
    await run(after(r));
    expect(gate.count).toBe(0);
  });

  test("新材料和她确认过的打架：两边都标“待确认”；那份材料去掉以后，她的又算数", async () => {
    const { first, input, run } = await ready();
    const materials = [...input.materials, extra("u1")];
    const clash = await run({ ...after(confirm(first, "拍几座桥", MINE)), materials });
    const hers = about(clash, "拍几座桥").find(f => f.confirmedByUser)!;
    expect(hers).toMatchObject({ statement: MINE, status: "待确认", reason: expect.stringContaining("批了") });
    expect(now(clash, "拍几座桥")).toBeUndefined();
    // 两边说的是一件事，变化里只说一次
    expect(clash.changes.filter(c => c.subject === "拍几座桥")).toMatchObject([{ kind: "变了", before: MINE, after: "还没定，要你确认", why: expect.stringContaining("批了") }]);
    // 她还没看，再跑一次也还是等她看，不过不用再说一遍
    const again = await run({ ...after(clash), materials });
    expect(about(again, "拍几座桥").find(f => f.confirmedByUser)!.status).toBe("待确认");
    expect(again.changes).toEqual([]);
    expect(now(await run(after(clash)), "拍几座桥")).toMatchObject({ statement: MINE, confirmedByUser: true });
  });

  test("去掉的待办不会自己冒出来，改过的状态和文字留着", async () => {
    const { first, run } = await ready();
    const todos = first.todos.map(t => (t.to === "闫姐" ? { ...t, removed: true, editedByUser: true } : t.to === "研发" ? { ...t, title: "问秦工能不能跳", state: "已解决" as const, editedByUser: true } : t));
    const r = await run({ previous: { ...first, todos }, people: first.people });
    expect(todoTo(r, "闫姐")).toMatchObject([{ removed: true }]);
    expect(todoTo(r, "研发")).toMatchObject([{ title: "问秦工能不能跳", state: "已解决" }]);
    expect(r.todos).toHaveLength(first.todos.length);
  });

  test("改过的稿子一个字不动，也不再重写；用到的结论变了，要提醒她", async () => {
    const { first, input, gate, run } = await ready();
    const body = "贺工，7 号墩那页好了，两座的事等袁工消息。";
    const drafts = first.drafts.map(d => (d.to === "贺旭" ? { ...d, body, factIds: [now(first, "拍几座桥")!.id], editedByUser: true } : d));
    const r = await run({ previous: { ...first, drafts }, people: first.people, materials: [...input.materials, extra("u1")] });
    expect(writing(gate.requests, "贺旭")).toHaveLength(0);
    expect(draftTo(r, "贺旭")).toMatchObject({ body, editedByUser: true, status: "要林可看", problems: [expect.stringContaining("拍几座桥")] });
  });

  test("留下来的旧稿子也写明和哪条一起发：以前存的没写，补上；那条消息没有了，就不写", async () => {
    const { first, run } = await ready();
    const mine = (d: Draft): Draft => ({ ...d, sendWith: undefined, editedByUser: true });
    const todos = first.todos.map(t => ({ ...t, removed: true }));
    const both = await run({ previous: { ...first, todos, drafts: first.drafts.map(mine) }, people: first.people });
    expect(draftTo(both, "袁工").sendWith).toBe(draftTo(both, "贺旭").id);
    const page = { ...mine(draftTo(first, "袁工")), sendWith: draftTo(first, "贺旭").id };
    const alone = await run({ previous: { ...first, todos, drafts: [page] }, people: first.people });
    expect(draftTo(alone, "袁工")).toMatchObject({ body: page.body });
    expect(alone.drafts.map(d => d.sendWith)).toEqual([undefined]);
  });

  test("只给某个人的习惯，只有写给他时才带", async () => {
    const habit = (id: string, text: string, to: string | null) => ({ id, text, to, confirmedAt: "2026-12-18", removed: false });
    const { gate, run } = await ready({}, { habits: [habit("1", "给贺工的消息写短一点", "贺工"), habit("2", "不用感叹号", null), { ...habit("3", "多用敬语", null), removed: true }] });
    await run();
    expect(writing(gate.requests, "贺旭")[0]!.user).toMatch(/写短一点[\s\S]*不用感叹号/);
    expect(writing(gate.requests, "闫姐")[0]!.user).not.toContain("写短一点");
    expect(gate.requests.some(q => q.user.includes("多用敬语"))).toBe(false);
  });
});
