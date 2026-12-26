// 演示用的数据：一开始的样子、各种状况、整理一次会变成什么。假后端在 demo.ts。
import type { AddMaterial, PageState } from "@/src/shared/api";
import type { Change, Draft, Fact, Material, RunState, RunStep, RunView, Todo } from "@/src/shared/types";
import type { AskTrouble } from "./demo-ask";
import * as mock from "./mock";
import { toIso, toMs } from "./time";

/** 某个项目整理出来的结果 */
type Result = Pick<PageState, "headline" | "facts" | "todos" | "drafts" | "changes" | "lastRunAt" | "isSample" | "isStale">;
type Shared = Pick<PageState, "now" | "nowIsSet" | "pretendPrimaryDown" | "projects" | "materials" | "product" | "people" | "habits" | "chat">;

export interface Run {
  view: RunView;
  /** 已经做了多久；停下时记住，接着整理时从这里继续 */
  spent: number;
  /** 从什么时候开始走的；null 表示停住不动 */
  since: number | null;
}

export interface Db {
  shared: Shared;
  results: Record<string, Result>;
  /** 他自己建的项目：删掉以后该打开哪个，拨到了什么时间。没拨过是 null，用真实时间 */
  own: Record<string, { from: string; now: string | null }>;
  /** 现在开着哪个。改时间改的是它的 */
  open: string;
  run: Run | null;
  firstProject: string;
  /** 下面几个用来模拟出状况 */
  isFull: boolean;
  isOffline: boolean;
  isEditedElsewhere: boolean;
  /** 提问时出什么状况 */
  askTrouble: AskTrouble | null;
}

const PLAN: { step: RunStep; total: number; ms: number }[] = [
  { step: "转文字", total: 1, ms: 700 },
  { step: "分项目", total: 1, ms: 800 },
  { step: "读", total: 12, ms: 2600 },
  { step: "合并", total: 1, ms: 1200 },
  { step: "起草", total: 4, ms: 1600 },
  { step: "检查", total: 4, ms: 900 },
];

let counter = 0;
export const newId = (prefix: string) => `${prefix}-${++counter}`;

// ---------- 一开始的样子 ----------

export const blank = (isStale: boolean): Result => ({ headline: null, facts: [], todos: [], drafts: [], changes: [], lastRunAt: null, isSample: false, isStale });

export function freshDb(): Db {
  const { SAMPLE_NOW: now, headline, facts, todos, drafts, projects, materials, product, people, habits } = mock;
  return structuredClone<Db>({
    shared: { now, nowIsSet: true, pretendPrimaryDown: false, projects, materials, product, people, habits, chat: [] },
    results: {
      [mock.BRIDGE]: { headline, facts, todos, drafts, changes: [], lastRunAt: now, isSample: true, isStale: false },
      [mock.RESERVOIR]: blank(true),
      [mock.UNIVERSITY]: blank(false),
    },
    own: {}, open: mock.BRIDGE, run: null, firstProject: mock.BRIDGE, isFull: false, isOffline: false, isEditedElsewhere: false, askTrouble: null,
  });
}

export function makeRun(state: RunState, more: Partial<RunView> = {}): Run {
  const view: RunView = {
    id: newId("run"), projectId: mock.BRIDGE, state, step: null, done: 0, total: 0, ahead: 0,
    startedAt: mock.SAMPLE_NOW, finishedAt: null, error: null, failed: [], log: mock.runLog, ...more,
  };
  return { view, spent: 1900, since: null };
}

const NEWS: AddMaterial = {
  projectId: mock.BRIDGE, kind: "chat", title: "微信：袁工", time: "2026-12-21T09:20:00+08:00", by: "袁工",
  text: "小林，处里批了，南渡也一起拍。你们把两座的价一起报一下",
};

/** 每种状态一开始是什么样。没写的就是默认的示例结果 */
export const SCENARIOS: Record<string, (db: Db) => void> = {
  queued: db => { db.run = makeRun("排队", { ahead: 3 }); },
  running: db => { db.run = makeRun("在跑", { step: "读", done: 12, total: 30 }); },
  stopped: db => { db.run = makeRun("停了", { step: "读", done: 114, total: 212 }); },
  stale: db => { insertMaterial(db, NEWS); },
  changed: db => {
    db.shared.now = "2026-12-21T09:30:00+08:00";
    insertMaterial(db, NEWS);
    finish(db, makeRun("在跑"));
  },
  failed: db => {
    const photo = insertMaterial(db, { ...NEWS, kind: "image", title: "小表照片.png", by: "许嘉禾", text: "" });
    finish(db, makeRun("在跑", { failed: [{ materialId: photo.id, reason: "照片太暗，认不出上面的字。" }] }));
  },
  down: db => {
    insertMaterial(db, NEWS);
    db.run = makeRun("出错", { step: "读", done: 2, total: 12, error: "模型服务太忙或者连不上，过一会儿再点一次" });
  },
  full: db => { insertMaterial(db, NEWS); db.isFull = true; },
  elsewhere: db => {
    db.shared.now = mock.LATER;
    db.shared.materials.push(mock.reservoirChat);
    Object.assign(db.results[mock.BRIDGE]!, structuredClone(mock.withLineFromReservoir()), { headline: "那张表打出来少一列，调好发 PDF 给贺旭。", lastRunAt: mock.LATER, isSample: false });
  },
  unsorted: db => { insertMaterial(db, { ...NEWS, projectId: null }); },
  conflict: db => { db.isEditedElsewhere = true; },
  new: db => { db.firstProject = mock.RESERVOIR; },
  empty: db => { db.firstProject = mock.UNIVERSITY; },
  offline: db => { db.isOffline = true; },
  // 下面几种都是提问时的状况，打开以后问一句就看得到
  "slow-answer": db => { db.askTrouble = "慢"; },
  "no-answer": db => { db.askTrouble = "没答成"; },
  "asked-out": db => { db.askTrouble = "次数用完"; },
  "lost-line": db => { db.askTrouble = "断网"; },
  restarted: db => { db.askTrouble = "重启"; },
};

// ---------- 整理一次 ----------

export function insertMaterial(db: Db, input: AddMaterial): Material {
  const material: Material = { ...input, id: newId("m"), origin: "user", removed: false, version: 1, addedAt: clockOf(db, db.open).now };
  db.shared.materials.push(material);
  markStale(db, material.projectId);
  return material;
}

/** 还没分到项目的材料，哪个项目都可能受影响 */
export function markStale(db: Db, projectId: string | null) {
  for (const [id, result] of Object.entries(db.results)) if (projectId === null || id === projectId) result.isStale = true;
}

/** 示例共用故事里的那一天；自己建的各有各的，没拨过就是真实时间 */
export function clockOf(db: Db, projectId: string): Pick<PageState, "now" | "nowIsSet"> {
  const own = db.own[projectId];
  return own ? { now: own.now ?? toIso(Date.now()), nowIsSet: own.now !== null } : { now: db.shared.now, nowIsSet: db.shared.nowIsSet };
}

/** 这个项目的、还没分到项目的，和别的项目里被这个项目引用了原话的 */
export function materialsFor(db: Db, projectId: string): Material[] {
  const quoted = new Set(db.results[projectId]!.facts.flatMap(fact => fact.quotes).map(quote => quote.materialId));
  return db.shared.materials.filter(material => material.projectId === projectId || material.projectId === null || quoted.has(material.id));
}

/** 前一步去掉了，等它结果的那几条就写明缺什么。现算，不存 */
export function withMissing(todos: Todo[]): Todo[] {
  return todos.map(todo => {
    const before = todos.find(one => one.removed && one.state !== "已解决" && todo.after?.includes(one.key));
    return { ...todo, missing: before && todo.state === "在等" ? `缺“${before.title}”的结果，那一条去掉了。` : null };
  });
}

/** 林可改过的留着，其余换成这次的结果 */
function keepEdits(old: Result, next: { facts: Fact[]; todos: Todo[]; drafts: Draft[] }) {
  return {
    facts: next.facts.map(fact => old.facts.find(was => was.id === fact.id && was.confirmedByUser) ?? fact),
    todos: next.todos.map(todo => old.todos.find(was => was.id === todo.id && was.editedByUser) ?? todo),
    drafts: next.drafts.map(draft => old.drafts.find(was => was.id === draft.id && was.editedByUser) ?? draft),
  };
}

function finish(db: Db, run: Run) {
  const { projectId, id: runId } = run.view;
  const now = db.shared.now;
  run.since = null;
  db.run = run;
  if (projectId !== mock.BRIDGE) {
    run.view = { ...run.view, state: "出错", error: "演示里只准备了第一个项目的结果。" };
    return;
  }
  run.view = { ...run.view, state: "完成", step: null, startedAt: toIso(toMs(now) - 36_000), finishedAt: now };
  for (const material of db.shared.materials) material.projectId ??= projectId;
  const old = db.results[projectId]!;
  const news = db.shared.materials.find(material => material.origin === "user" && !material.removed && material.text.includes("南渡"));
  const had = old.facts.some(fact => fact.id === "scope-new");
  const next = structuredClone(news ? mock.withSecondBridge(news) : { facts: mock.facts, todos: mock.todos, drafts: mock.drafts });
  const changes = news && !had ? mock.changesWhenAdded("scope-new") : !news && had ? mock.changesWhenRemoved : [];
  db.results[projectId] = {
    ...keepEdits(old, next),
    headline: mock.headline,
    changes: changes.map((change): Change => ({ ...change, projectId, runId, at: now })),
    lastRunAt: now, isSample: false, isStale: false,
  };
}

/** 按走过的时间算出现在做到哪一步，时间够了就算做完 */
export function advance(db: Db, run: Run) {
  if (run.since === null) return;
  let rest = run.spent + Date.now() - run.since;
  for (const { step, total, ms } of PLAN) {
    if (rest < ms) {
      run.view = { ...run.view, state: "在跑", step, total, done: Math.floor((rest / ms) * total), ahead: 0 };
      return;
    }
    rest -= ms;
  }
  finish(db, run);
}
