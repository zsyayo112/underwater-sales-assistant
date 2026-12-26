// 页面上除了问助手以外的部分，不打开网页就能测的：大字写什么、怎么算搜到了、哪些说法算"原来"、什么时候说没通过检查、快到期怎么提醒、排不上时放什么按钮。
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type App, AppContext } from "@/components/app-context";
import { DraftView } from "@/components/drafts";
import { FactEvidence } from "@/components/evidence";
import { Facts } from "@/components/facts";
import { createDemo } from "@/components/demo";
import { hasWords } from "@/components/find";
import { Footer } from "@/components/footer";
import { headlineOf } from "@/components/headline-words";
import { RunStrip } from "@/components/run-strip";
import { Todos } from "@/components/todos";
import { factRows, remindersOf, stateBefore } from "@/components/words";
import type { PageState } from "@/src/shared/api";
import type { Material } from "@/src/shared/types";
import { draft, fact, todo } from "@/src/store/testing";

/** 渲染出来的字，去掉标签 */
function show<P extends object>(Part: ComponentType<P>, props: P, state: Partial<PageState>, app: Partial<App> = {}): string {
  const page = { projectId: "tent", projects: [], materials: [], product: "", people: [], facts: [], todos: [], drafts: [], habits: [], ...state };
  const html = renderToStaticMarkup(createElement(AppContext, { value: { ...app, state: page } as unknown as App }, createElement(Part, props)));
  return html.replace(/<[^>]+>/g, "");
}

describe("最上面的大字", () => {
  const send = todo("t1", "发样品照片给丁工", { due: "2026-12-24T17:00:00+08:00" });
  const reply = todo("t2", "等丁工回租几顶帐篷", { state: "在等", waitingFor: "丁工" });
  const ask = todo("t3", "问老郝场地能不能进车");
  const headline = "周四五点前把样品照片发给丁工。租帐篷的价，等丁工回几顶。";
  const done = (one: typeof send) => ({ ...one, state: "已解决" as const });

  it("说的事还没办完，就照助手写的", () => {
    expect(headlineOf({ headline, todos: [send, reply, ask] })).toBe(headline);
    expect(headlineOf({ headline, todos: [send, reply, done(ask)] })).toBe(headline);
  });
  it("第一句的事勾掉了，换成下一件要做的，还在等的那句留着；恢复以后又变回来", () => {
    expect(headlineOf({ headline, todos: [done(send), reply, ask] })).toBe("问老郝场地能不能进车。租帐篷的价，等丁工回几顶。");
    expect(headlineOf({ headline, todos: [{ ...send, removed: true }, reply, ask] })).toBe("问老郝场地能不能进车。租帐篷的价，等丁工回几顶。");
    expect(headlineOf({ headline, todos: [done(send), reply] })).toBe("租帐篷的价，等丁工回几顶。");
  });
  it("第二句的事勾掉了，第一句不动", () => {
    expect(headlineOf({ headline, todos: [send, done(reply), ask] })).toBe("周四五点前把样品照片发给丁工。");
  });
  it("说的几条都勾掉了，只剩下一件要做的；全勾完就直说", () => {
    expect(headlineOf({ headline, todos: [done(send), done(reply), ask] })).toBe("问老郝场地能不能进车。");
    expect(headlineOf({ headline, todos: [done(send), done(reply), done(ask)] })).toBe("现在没有要做的事。");
  });
  it("助手没写这句话：写最急的那件；一件都没有也直说", () => {
    expect(headlineOf({ headline: null, todos: [ask, send] })).toBe("发样品照片给丁工");
    expect(headlineOf({ headline: null, todos: [] })).toBe("现在没有要做的事。");
    expect(headlineOf({ headline: "现在没有要跟进的事。", todos: [] })).toBe("现在没有要跟进的事。");
  });
});

describe("搜索", () => {
  it("空格不算数，两边都一样", () => {
    expect(hasWords("租金是3.2万元", "3.2 万")).toBe(true);
    expect(hasWords("租金是 3 万 2", "3万2")).toBe(true);
  });
  it("打了好几个词，每个都要有，先后不管；什么都没打就全算", () => {
    expect(hasWords("样品丁工要周四前看到", "丁工 样品")).toBe(true);
    expect(hasWords("样品丁工要周四前看到", "丁工 帐篷")).toBe(false);
    expect(hasWords("随便", "  ")).toBe(true);
  });
});

describe("同一件事的几种说法", () => {
  const price = (id: string, statement: string, more = {}) => fact(id, statement, { projectId: "tent", subject: "租金", quotes: [{ materialId: "m1", text: statement }], ...more });
  const now = price("a", "三百一顶");
  const old = price("b", "两百一顶", { status: "已过时", replacedBy: "a" });
  const unsure = price("c", "可能四百一顶", { status: "待确认" });

  it("还没定的不写成“原来”，写明待确认；过时的才是“原来”", () => {
    const text = show(Facts, {}, { facts: [now, old, unsure] });
    expect(text).toContain("待确认 可能四百一顶");
    expect(text).toContain("原来：两百一顶");
    expect(text).not.toContain("原来：可能四百");
  });
  it("只有过时的才算“原来”，还没定的单独放", () => {
    expect(factRows([unsure, old, now])).toEqual([{ subject: "租金", now, unsure: [unsure], before: [old] }]);
    expect(factRows([old])).toEqual([{ subject: "租金", now: null, unsure: [], before: [old] }]);
  });
  it("点开一条，看得到另一种还没定的说法；从那条也回得来", () => {
    expect(show(FactEvidence, { id: "a" }, { facts: [now, old, unsure] })).toMatch(/还没定：可能四百一顶.*原来：两百一顶/);
    expect(show(FactEvidence, { id: "c" }, { facts: [now, old, unsure] })).toContain("现在：三百一顶");
    expect(show(FactEvidence, { id: "b" }, { facts: [now, old, unsure] }).match(/现在：/g)).toHaveLength(1); // 取代它的那条不写两遍
  });
});

describe("没通过检查的消息", () => {
  const failed = draft("d1", "丁工，照片都给你了。", { status: "要林可看", problems: ["“都给你了”还没有依据"] });
  const text = (more = {}) => show(DraftView, { draft: { ...failed, ...more } }, {});

  it("写明哪里没通过；她改过以后就不再说，免得引的还是旧句子", () => {
    expect(text()).toContain("没通过检查“都给你了”还没有依据");
    expect(text({ body: "丁工，先给你三张。", editedByUser: true })).toBe("丁工，先给你三张。复制改");
  });
});

describe("待办左边那一栏和最上面的提醒", () => {
  const at = (time: string) => Date.parse(`2026-12-24T${time}:00+08:00`);
  /** 等老郝给价，才能报给丁工，周四中午前要报 */
  const heldUp = todo("t4", "把场地的价报给丁工", { state: "在等", waitingFor: "老郝", after: ["价|询问|老郝"], due: "2026-12-24T12:00:00+08:00" });
  const reply = todo("t5", "等丁工回几顶", { state: "在等", waitingFor: "丁工", due: "2026-12-24T12:00:00+08:00" });
  const left = (one: typeof heldUp, time: string) => show(Todos, {}, { todos: [one], lastRunAt: "2026-12-24T08:00:00+08:00" }, { now: at(time) });

  it("要交的东西卡在别人那里：到期前就写还剩多久，过了改成去问", () => {
    expect(left(heldUp, "09:00")).toContain("在等老郝还有 3 小时今天 12:00 前");
    expect(left({ ...heldUp, due: "2026-12-27T12:00:00+08:00" }, "09:00")).toContain("在等老郝周日 12:00 前");
    expect(left(heldUp, "13:00")).toContain("该问老郝一声了今天 12:00 前");
    expect(remindersOf([heldUp], at("09:00"))).toMatchObject([{ urgency: "快到期", text: "还有 3 小时，还在等老郝" }]);
    expect(remindersOf([heldUp], at("13:00"))).toMatchObject([{ urgency: "该催", text: "该问老郝一声了" }]);
  });
  it("只是等人回话的：写得出说好的时间，没到就不催", () => {
    expect(left(reply, "09:00")).toContain("在等丁工今天 12:00 前");
    expect(left(reply, "09:00")).not.toContain("还有 3 小时");
    expect(remindersOf([reply], at("09:00"))).toEqual([]);
    expect(remindersOf([reply], at("13:00"))).toHaveLength(1);
  });
  it("勾掉再恢复：回话到了才轮到的，存的还是“在等”，前一条取消勾选它才变得回去", () => {
    const answered = todo("t6", "等老郝回价", { key: "价|询问|老郝", state: "已解决", waitingFor: "老郝" });
    expect(stateBefore({ ...heldUp, state: "要做" }, [answered])).toBe("在等");
    expect(stateBefore({ ...heldUp, state: "要做" }, [{ ...answered, state: "在等", removed: true }])).toBe("要做"); // 没等到，她自己补上的
    expect(stateBefore(todo("t1", "发照片"), [answered])).toBe("要做");
    expect(stateBefore({ ...reply, state: "已解决" }, [])).toBe("在等");
  });
  it("消息没通过检查的写出来；她改过以后就不写了", () => {
    const failed = draft("d1", "丁工，照片都给你了。", { status: "要林可看", problems: ["还没有依据"] });
    const page = (more = {}) => show(Todos, {}, { todos: [todo("t1", "发照片", { draftId: "d1" })], drafts: [{ ...failed, ...more }], lastRunAt: "2026-12-24T08:00:00+08:00" }, { now: at("09:00") });
    expect(page()).toContain("消息没通过检查");
    expect(page({ editedByUser: true })).not.toContain("没通过检查");
  });
});

describe("最上面那一条", () => {
  const strip = (canRetry: boolean) => show(RunStrip, {}, { run: null, lastRunAt: "2026-12-24T08:00:00+08:00", isStale: true }, { runProblem: { text: "没排上。", canRetry } });
  it("再点一次可能就好的，放“再试一次”；次数用完这种，不放", () => {
    expect(strip(true)).toBe("没排上。再试一次");
    expect(strip(false)).toBe("没排上。");
  });
});

describe("演示用的假后端", () => {
  it("自己建的项目用真实时间，能单独拨，不影响示例；删掉以后回到建它时开着的那个", async () => {
    const demo = createDemo(null);
    const sample = await demo.load(null);
    const mine = await demo.addProject({ name: "帐篷", code: null });
    expect((await demo.addProject({ name: "帐篷", code: null })).id).toBe(mine.id);
    const opened = await demo.load(mine.id);
    expect(opened.nowIsSet).toBe(false);
    expect(Math.abs(Date.parse(opened.now) - Date.now())).toBeLessThan(5000);

    await demo.editSettings({ now: "2027-01-02T09:00:00+08:00" });
    expect(await demo.load(mine.id)).toMatchObject({ now: "2027-01-02T09:00:00+08:00", nowIsSet: true });
    expect((await demo.load(sample.projectId)).now).toBe(sample.now);

    await demo.addMaterial({ projectId: mine.id, kind: "note", title: "便签", time: null, by: null, text: "要三顶" });
    await demo.reset(); // 恢复的是示例，自己建的留着，时间回到真实时间
    expect(await demo.load(mine.id)).toMatchObject({ nowIsSet: false, materials: [{ text: "要三顶" }] });

    await expect(demo.removeProject(sample.projectId)).rejects.toThrow("示例项目不能删");
    expect((await demo.removeProject(mine.id)).id).toBe(sample.projectId);
    const after = await demo.load(mine.id);
    expect(after.projectId).toBe(sample.projectId);
    expect(after.projects.map(project => project.id)).not.toContain(mine.id);
  });
});

describe("恢复示例", () => {
  const material = (origin: Material["origin"], more = {}) => ({ id: "m1", projectId: "tent", origin, removed: false, ...more }) as Material;
  it("只在示例项目里有：材料全去掉了也有；自己建的项目换成删掉它", () => {
    expect(show(Footer, {}, { materials: [material("given", { removed: true })] })).toBe("恢复示例");
    expect(show(Footer, {}, { materials: [material("user"), material("given", { id: "m2", projectId: "bridge" })] })).toBe("删掉这个项目");
    expect(show(Footer, {}, {})).toBe("删掉这个项目");
  });
});
