// 演示用的假后端：和 api.ts 里的真后端长得一样，数据放在内存里，刷新就还原。
// 网址 ?demo=1 进来；再加 &state=running 这类参数，可以直接看某一种状态，名字见 demo-data.ts 里的 SCENARIOS。
import type { PageState } from "@/src/shared/api";
import { type Backend, RequestError } from "./api";
import { createAsks } from "./demo-ask";
import { advance, blank, clockOf, freshDb, insertMaterial, makeRun, markStale, materialsFor, newId, type Run, SCENARIOS, withMissing } from "./demo-data";
import * as mock from "./mock";
import { PRODUCT_ID } from "./shared-names";
import { toIso } from "./time";

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export function createDemo(scenario: string | null): Backend {
  let db = freshDb();
  SCENARIOS[scenario ?? ""]?.(db);
  let asks = createAsks(db.shared, db.askTrouble);

  function snapshot(wanted: string | null): PageState {
    const projectId = wanted && db.results[wanted] ? wanted : db.firstProject;
    db.open = projectId;
    if (db.run) advance(db, db.run);
    const asking = asks.now(projectId); // 先算这个：答好了的，这时候才放进 chat
    const result = db.results[projectId]!;
    const materials = materialsFor(db, projectId);
    // 一个人可能在好几个项目里。别的项目的原话这里打不开，就不带
    const shown = new Set([PRODUCT_ID, ...materials.map(material => material.id)]);
    return structuredClone({
      ...db.shared, ...result, ...clockOf(db, projectId), projectId, materials,
      todos: withMissing(result.todos),
      people: db.shared.people.map(person => ({ ...person, quotes: person.quotes.filter(quote => shown.has(quote.materialId)) })),
      chat: db.shared.chat.filter(turn => turn.projectId === projectId),
      asking,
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
      const same = db.shared.projects.find(one => one.name === input.name.trim());
      if (same) return structuredClone(same);
      const project = { ...input, id: newId("project") };
      db.shared.projects.push(project);
      db.results[project.id] = blank(false);
      db.own[project.id] = { from: db.own[db.open]?.from ?? db.open, now: null };
      return structuredClone(project);
    },
    async removeProject(id) {
      const { projects, materials, chat } = db.shared;
      if (!db.own[id]) throw new RequestError("bad_input", "示例项目不能删。");
      const next = projects.find(project => project.id === db.own[id]!.from)!;
      db.shared.projects = projects.filter(project => project.id !== id);
      db.shared.materials = materials.filter(material => material.projectId !== id);
      db.shared.chat = chat.filter(turn => turn.projectId !== id);
      delete db.results[id];
      delete db.own[id];
      return structuredClone(next);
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
      const run = makeRun("在跑", { projectId, step: "转文字", total: 1, startedAt: clockOf(db, projectId).now, log });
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
    ask: input => asks.ask(input),
    getAsk: (projectId, id) => asks.getAsk(projectId, id),
    stopAsk: (projectId, id) => asks.stopAsk(projectId, id),
    dropSuggestion: async (_projectId, turnId) => change(db.shared.chat, turnId, { suggestMaterial: null }),
    async addHabit(input) {
      const habit = { ...input, id: newId("h"), confirmedAt: db.shared.now, removed: false };
      db.shared.habits.push(habit);
      return structuredClone(habit);
    },
    editHabit: async (id, patch) => change(db.shared.habits, id, patch),
    editPerson: async (id, patch) => change(db.shared.people, id, patch),
    async editSettings({ now, pretendPrimaryDown }) {
      const own = db.own[db.open];
      if (now !== undefined && own) own.now = now;
      else if (now !== undefined) Object.assign(db.shared, { now: now ?? toIso(Date.now()), nowIsSet: now !== null });
      if (pretendPrimaryDown !== undefined) db.shared.pretendPrimaryDown = pretendPrimaryDown;
    },
    async reset() {
      const { own, results, shared } = db;
      db = freshDb();
      // 恢复的是示例，自己建的项目留着
      const isMine = (id: string | null) => id !== null && id in own;
      db.shared.projects.push(...shared.projects.filter(project => isMine(project.id)));
      db.shared.materials.push(...shared.materials.filter(material => isMine(material.projectId)));
      db.shared.chat.push(...shared.chat.filter(turn => isMine(turn.projectId)));
      for (const [id, { from }] of Object.entries(own)) {
        db.own[id] = { from, now: null };
        db.results[id] = results[id]!;
      }
      asks = createAsks(db.shared, null);
    },
  };
}
