// 页面上除了问助手以外的部分，不打开网页就能测的：大字写什么、怎么算搜到了、哪些说法算"原来"、什么时候说没通过检查。
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type App, AppContext } from "@/components/app-context";
import { DraftView } from "@/components/drafts";
import { FactEvidence } from "@/components/evidence";
import { Facts } from "@/components/facts";
import { hasWords } from "@/components/find";
import { Footer } from "@/components/footer";
import { headlineOf } from "@/components/headline-words";
import type { PageState } from "@/src/shared/api";
import type { Material } from "@/src/shared/types";
import { draft, fact, todo } from "@/src/store/testing";

/** 渲染出来的字，去掉标签 */
function show<P extends object>(Part: ComponentType<P>, props: P, state: Partial<PageState>): string {
  const page = { projectId: "tent", projects: [], materials: [], product: "", people: [], facts: [], todos: [], drafts: [], habits: [], ...state };
  const html = renderToStaticMarkup(createElement(AppContext, { value: { state: page } as unknown as App }, createElement(Part, props)));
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
  it("点开一条，看得到另一种还没定的说法；从那条也回得来", () => {
    expect(show(FactEvidence, { id: "a", edit: false }, { facts: [now, old, unsure] })).toMatch(/还没定：可能四百一顶.*原来：两百一顶/);
    expect(show(FactEvidence, { id: "c", edit: false }, { facts: [now, old, unsure] })).toContain("现在：三百一顶");
    expect(show(FactEvidence, { id: "b", edit: false }, { facts: [now, old, unsure] }).match(/现在：/g)).toHaveLength(1); // 取代它的那条不写两遍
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

describe("恢复示例", () => {
  const material = (origin: Material["origin"], more = {}) => ({ id: "m1", projectId: "tent", origin, removed: false, ...more }) as Material;
  it("只在示例项目里有：材料全去掉了也有；自己建的项目没有", () => {
    expect(show(Footer, {}, { materials: [material("given", { removed: true })] })).toBe("恢复示例");
    expect(show(Footer, {}, { materials: [material("user"), material("given", { id: "m2", projectId: "bridge" })] })).toBe("");
    expect(show(Footer, {}, {})).toBe("");
  });
});
