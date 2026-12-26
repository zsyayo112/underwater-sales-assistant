// 演示用的假后端：和 api.ts 里的真后端长得一样，数据放在内存里，刷新就还原。
// 网址 ?demo=1 进来；再加 &state=running 这类参数，可以直接看某一种状态，名字见 SCENARIOS。
import type { AddMaterial, PageState } from "@/src/shared/api";
import type { Change, ChatTurn, Draft, Fact, Material, Quote, RunState, RunStep, RunView, Todo } from "@/src/shared/types";
import { type Backend, RequestError } from "./api";
import * as mock from "./mock";
import { PRODUCT_ID } from "./shared-names";
import { toIso, toMs } from "./time";

/** 某个项目整理出来的结果 */
type Result = Pick<PageState, "headline" | "facts" | "todos" | "drafts" | "changes" | "lastRunAt" | "isSample" | "isStale">;
type Shared = Pick<PageState, "now" | "nowIsSet" | "pretendPrimaryDown" | "projects" | "materials" | "product" | "people" | "habits" | "chat">;

interface Run {
  view: RunView;
  /** 已经做了多久；停下时记住，接着整理时从这里继续 */
  spent: number;
  /** 从什么时候开始走的；null 表示停住不动 */
  since: number | null;
}

interface Db {
  shared: Shared;
  results: Record<string, Result>;
  run: Run | null;
  firstProject: string;
  /** 下面几个用来模拟出状况 */
  isFull: boolean;
  isOffline: boolean;
  isEditedElsewhere: boolean;
}

const PLAN: { step: RunStep; total: number; ms: number }[] = [
  { step: "转文字", total: 1, ms: 700 },
  { step: "分项目", total: 1, ms: 800 },
  { step: "读", total: 12, ms: 2600 },
  { step: "合并", total: 1, ms: 1200 },
  { step: "起草", total: 4, ms: 1600 },
  { step: "检查", total: 4, ms: 900 },
];

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
let counter = 0;
const newId = (prefix: string) => `${prefix}-${++counter}`;

// ---------- 一开始的样子 ----------

const blank = (isStale: boolean): Result => ({ headline: null, facts: [], todos: [], drafts: [], changes: [], lastRunAt: null, isSample: false, isStale });

function freshDb(): Db {
  const { SAMPLE_NOW: now, headline, facts, todos, drafts, projects, materials, product, people, habits } = mock;
  return structuredClone<Db>({
    shared: { now, nowIsSet: true, pretendPrimaryDown: false, projects, materials, product, people, habits, chat: [] },
    results: {
      [mock.BRIDGE]: { headline, facts, todos, drafts, changes: [], lastRunAt: now, isSample: true, isStale: false },
      [mock.RESERVOIR]: blank(true),
      [mock.UNIVERSITY]: blank(false),
    },
    run: null, firstProject: mock.BRIDGE, isFull: false, isOffline: false, isEditedElsewhere: false,
  });
}

function makeRun(state: RunState, more: Partial<RunView> = {}): Run {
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
const SCENARIOS: Record<string, (db: Db) => void> = {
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
};

// ---------- 整理一次 ----------

function insertMaterial(db: Db, input: AddMaterial): Material {
  const material: Material = { ...input, id: newId("m"), origin: "user", removed: false, version: 1, addedAt: db.shared.now };
  db.shared.materials.push(material);
  markStale(db, material.projectId);
  return material;
}

/** 还没分到项目的材料，哪个项目都可能受影响 */
function markStale(db: Db, projectId: string | null) {
  for (const [id, result] of Object.entries(db.results)) if (projectId === null || id === projectId) result.isStale = true;
}

/** 这个项目的、还没分到项目的，和别的项目里被这个项目引用了原话的 */
function materialsFor(db: Db, projectId: string): Material[] {
  const quoted = new Set(db.results[projectId]!.facts.flatMap(fact => fact.quotes).map(quote => quote.materialId));
  return db.shared.materials.filter(material => material.projectId === projectId || material.projectId === null || quoted.has(material.id));
}

/** 前一步去掉了，等它结果的那几条就写明缺什么。现算，不存 */
function withMissing(todos: Todo[]): Todo[] {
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
function advance(db: Db, run: Run) {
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

// ---------- 回答 ----------

type Reply = Pick<ChatTurn, "text" | "quotes" | "suggestMaterial">;
function reply(text: string, quotes: [string, string][] = [], suggestMaterial: string | null = null): Reply {
  return { text, suggestMaterial, quotes: quotes.map(([materialId, line]): Quote => ({ materialId, text: line })) };
}

const ANSWERS: [RegExp, Reply][] = [
  [/6\.?8|价|多少钱/, reply("不能。6.8 万是两座桥跑一趟的大概数，还没算差旅。现在先只拍望桐桥，价还没定，要重新问闫姐。", [
    ["b-recording", "六八那个上回是您问我如果两个地方跑一次，大概怎么弄，我还没让他们算出差"],
    ["b-note", "6万8算的两座，只跑望桐怎么算？问闫姐"],
  ])],
  [/等/, reply("在等贺旭回机器的配件，他说 12/18 晚上回。回了以后，再单独给他报机器价。", [["b-chat-hexu", "他们还提了个什么配件，晚上回你"]])],
  [/不能|别说|哪些话/, reply("有三样。检测结论和病害等级不写，那是另外签的。样例页先不放公司名。机器报价只给贺旭，不能放进给袁工的那份。", [
    ["b-recording", "测什么评什么是另外签的"],
    ["b-chat-hexu", "公司名先别放，我拿去给袁工看下"],
    ["b-chat-hexu", "机器那个价单独发我哈，抬头开沅砺，别放袁工那份里"],
  ])],
];

function answer(question: string): Reply {
  const isNews = /批了|改到|改成|提前|推迟|同意|回了|刚说/.test(question) && !/[?？吗]/.test(question);
  if (isNews) return reply("材料里还没有这件事。", [], question);
  return ANSWERS.find(([pattern]) => pattern.test(question))?.[1] ?? reply("材料里没有提到这件事，我不能乱说。有新消息的话，可以加进来。");
}

// ---------- 假后端 ----------

export function createDemo(scenario: string | null): Backend {
  let db = freshDb();
  SCENARIOS[scenario ?? ""]?.(db);

  function snapshot(wanted: string | null): PageState {
    const projectId = wanted && db.results[wanted] ? wanted : db.firstProject;
    if (db.run) advance(db, db.run);
    const result = db.results[projectId]!;
    const materials = materialsFor(db, projectId);
    // 一个人可能在好几个项目里。别的项目的原话这里打不开，就不带
    const shown = new Set([PRODUCT_ID, ...materials.map(material => material.id)]);
    return structuredClone({
      ...db.shared, ...result, projectId, materials,
      todos: withMissing(result.todos),
      people: db.shared.people.map(person => ({ ...person, quotes: person.quotes.filter(quote => shown.has(quote.materialId)) })),
      chat: db.shared.chat.filter(turn => turn.projectId === projectId),
      asking: null,
      run: db.run?.view.projectId === projectId ? db.run.view : null,
    });
  }

  function change<T extends { id: string }>(list: T[], id: string, patch: Partial<T>): T {
    const item = list.find(one => one.id === id);
    if (!item) throw new RequestError("not_found", "这一条已经不在了，刷新一下再看。");
    return structuredClone(Object.assign(item, patch));
  }

  function currentRun(id: string): Run {
    if (db.run?.view.id !== id) throw new RequestError("not_found", "这次整理已经找不到了，重新点一次。");
    advance(db, db.run);
    return db.run;
  }

  const bridge = () => db.results[mock.BRIDGE]!;

  return {
    async load(projectId) {
      await wait(150);
      if (db.isOffline) throw new RequestError("offline", "网络断了，连上以后再试一次。");
      return snapshot(projectId);
    },
    async addProject(input) {
      const project = { ...input, id: newId("project") };
      db.shared.projects.push(project);
      db.results[project.id] = blank(false);
      return structuredClone(project);
    },
    addMaterial: async input => structuredClone(insertMaterial(db, input)),
    async editMaterial(id, { version, patch }) {
      const material = db.shared.materials.find(one => one.id === id);
      if (material && db.isEditedElsewhere) {
        db.isEditedElsewhere = false;
        Object.assign(material, { text: `${material.text.trimEnd()}\n样例最好周一下班前到袁工手里\n`, version: material.version + 1 });
      }
      if (material && material.version !== version) throw new RequestError("conflict", "这份材料刚在别处改过。", structuredClone(material));
      markStale(db, material?.projectId ?? null);
      return change(db.shared.materials, id, { ...patch, version: version + 1 });
    },
    async upload(file) {
      await wait(600);
      const isText = /\.(txt|csv|md)$/i.test(file.name);
      const text = isText ? await file.text() : `（演示）这里会显示从“${file.name}”里读出来的文字，看过、改好再加进来。`;
      const kind = /\.(png|jpe?g)$/i.test(file.name) ? "image" : /\.(xlsx|csv)$/i.test(file.name) ? "sheet" : "document";
      return { kind, title: file.name, text };
    },
    async startRun(projectId) {
      await wait(200);
      if (db.isFull) throw new RequestError("too_many", "现在用的人太多，排不进去了。先看现在的结果，过几分钟再点。");
      if (db.run && ["排队", "在跑"].includes(db.run.view.state)) return { run: structuredClone(db.run.view), reused: true };
      const switched = mock.runLog.map(entry => (entry.model ? { ...entry, usedFallback: true, tries: 3 } : entry));
      const log = db.shared.pretendPrimaryDown ? switched : mock.runLog;
      const run = makeRun("在跑", { projectId, step: "转文字", total: 1, startedAt: db.shared.now, log });
      db.run = { ...run, spent: 0, since: Date.now() };
      return { run: structuredClone(run.view), reused: false };
    },
    getRun: async id => structuredClone(currentRun(id).view),
    async actOnRun(id, action) {
      const run = currentRun(id);
      if (action === "stop") run.spent += run.since === null ? 0 : Date.now() - run.since;
      run.since = action === "stop" ? null : Date.now();
      run.view = { ...run.view, state: action === "stop" ? "停了" : "在跑", ahead: 0, error: null };
      return structuredClone(run.view);
    },
    async editFact(id, patch) {
      markStale(db, mock.BRIDGE);
      return change(bridge().facts, id, { ...patch, confirmedByUser: true });
    },
    editTodo: async (id, patch) => change(bridge().todos, id, { ...patch, editedByUser: true }),
    editDraft: async (id, patch) => change(bridge().drafts, id, { ...patch, editedByUser: true }),
    async ask({ projectId, question }) {
      await wait(900);
      const turn = { projectId, at: db.shared.now };
      const mine: ChatTurn = { ...turn, id: newId("q"), role: "林可", text: question, quotes: [], suggestMaterial: null };
      const theirs: ChatTurn = { ...turn, id: newId("a"), role: "助手", ...answer(question) };
      db.shared.chat.push(mine, theirs);
      return structuredClone(theirs);
    },
    async addHabit(input) {
      const habit = { ...input, id: newId("h"), confirmedAt: db.shared.now, removed: false };
      db.shared.habits.push(habit);
      return structuredClone(habit);
    },
    editHabit: async (id, patch) => change(db.shared.habits, id, patch),
    editPerson: async (id, patch) => change(db.shared.people, id, patch),
    async editSettings({ now, pretendPrimaryDown }) {
      if (now !== undefined) Object.assign(db.shared, { now: now ?? toIso(Date.now()), nowIsSet: now !== null });
      if (pretendPrimaryDown !== undefined) db.shared.pretendPrimaryDown = pretendPrimaryDown;
    },
    async reset() {
      db = freshDb();
    },
  };
}
