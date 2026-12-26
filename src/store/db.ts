// 资料库：材料、整理出来的结果、记住的东西，都从这里存取。
// 每个方法都带访客编号，谁也看不到别人的。
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { ConflictError, type Store } from "../shared/contracts";
import type { ChatTurn, Fact } from "../shared/types";
import { openItems, type Basis, type Kinds, type Row } from "./items";
import { saveKnowledge } from "./knowledge";
import { spend, takeQuota } from "./quota";
import { openSearch } from "./search";
import { fillSample, ownerOf, roomsOf, sampleProject } from "./seed";
import { atomic, openDb } from "./tables";
import { beijing } from "./time";

const ONE_DAY = 24 * 3_600_000;

/** 没给的项不算改 */
const given = <T extends object>(patch: T) => Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as T;

/** many：一个项目的记录超过这么多条，才用词表搜 */
export function openStore(path: string, { dataDir = "data", many = 5_000 } = {}): Store & { close(): void } {
  const db = openDb(path);
  const items = openItems(db, many);
  const sql = {
    arrive: db.prepare("insert into visitor(id, seen) values(?, ?) on conflict do nothing"),
    seen: db.prepare("update visitor set seen = ? where id = ?"),
    rooms: db.prepare("select id, seen from visitor"),
    leave: db.prepare("delete from visitor where id = ?"),
    dropItems: db.prepare("delete from item where visitor = ?"),
    dropPieces: db.prepare("delete from piece where visitor = ?"),
    dropLogs: db.prepare("delete from job_log where job in (select id from job where visitor = ?)"),
    dropQuota: db.prepare("delete from quota where who = ?"),
    voidJobs: db.prepare("update job set visitor = '', state = '停了' where visitor = ?"),
    sweepJobs: db.prepare("delete from job where visitor = '' and (owner is null or owner not in (select worker from alive))"),
    run: db.prepare("select visitor, materials, edits from job where id = ?"),
    failed: db.prepare("update job set failed = ? where id = ?"),
  };

  /** 删掉他的一切。正在跑的那次不算数了，它的结果不会再存进来 */
  function forget(visitor: string): void {
    sql.dropItems.run(visitor);
    sql.dropPieces.run(visitor);
    sql.dropLogs.run(visitor);
    sql.voidJobs.run(visitor);
    sql.sweepJobs.run();
  }

  /** 林可改了几项：照改，并记下改了哪几项，下次整理不盖掉 */
  function edit<K extends keyof Kinds>(visitor: string, kind: K, id: string, change: Partial<Kinds[K]>): Kinds[K] {
    return atomic(db, () => {
      const { item, patch } = items.get(visitor, kind, id);
      const changed = given(change);
      return items.save(visitor, kind, { ...item, ...changed }, { ...patch, ...changed }, items.edits(visitor) + 1);
    });
  }

  /** 去掉只是打个记号，随时能恢复 */
  function mark<K extends "material" | "habit">(visitor: string, kind: K, id: string, removed: boolean): Kinds[K] {
    return atomic(db, () => items.save(visitor, kind, { ...items.get(visitor, kind, id).item, removed }));
  }

  /** 上次整理开始以后，材料变过没有，她改过结论没有。只看这两样：勾待办、拨时间不会让结果变旧 */
  const changedSince = (visitor: string, basis: Basis, facts: Row<Fact>[]) =>
    items.basis(visitor).materials !== basis.materials || facts.some(({ edited }) => edited !== null && edited > basis.edits);

  /** 这个项目有没有材料：它自己的，和还没分到项目的 */
  const hasMaterial = (visitor: string, projectId: string) =>
    items.list(visitor, "material").some(m => !m.removed && (m.projectId === projectId || m.projectId === null));

  const settings = (visitor: string) => {
    const { now = null, pretendPrimaryDown = false } = items.list(visitor, "settings")[0] ?? {};
    return { now, pretendPrimaryDown };
  };

  return {
    openVisitor(visitor) {
      return atomic(db, () => {
        const isNew = Boolean(sql.arrive.run(visitor, Date.now()).changes);
        if (isNew) fillSample(items, visitor, dataDir);
        else sql.seen.run(Date.now(), visitor);
        return { isNew };
      });
    },
    resetVisitor(visitor) {
      atomic(db, () => {
        forget(visitor);
        fillSample(items, visitor, dataDir);
      });
    },
    dropOldVisitors(days) {
      return atomic(db, () => {
        const rooms = sql.rooms.all() as { id: string; seen: number }[];
        // 按人算，不按屋子算：他只看水库那一场，另外两场的聊天和自己建的项目也要留着
        const came = new Set(rooms.filter(({ seen }) => seen >= Date.now() - days * ONE_DAY).map(({ id }) => ownerOf(id)));
        const gone = rooms.filter(({ id }) => !came.has(ownerOf(id)));
        for (const { id } of gone) {
          forget(id);
          sql.dropQuota.run(ownerOf(id));
          sql.leave.run(id);
        }
        return new Set(gone.map(({ id }) => ownerOf(id))).size;
      });
    },

    settings,
    saveSettings(visitor, patch) {
      return atomic(db, () => {
        const saved = { ...settings(visitor), ...given(patch) };
        items.save(visitor, "settings", { id: "settings", ...saved });
        return saved;
      });
    },

    projects: visitor => items.list(visitor, "project"),
    everyProject: visitor => roomsOf(ownerOf(visitor)).flatMap(room => {
      const projects = items.list(room, "project");
      return (projects.length ? projects : [sampleProject(room, dataDir)]).map(project => ({ room, project }));
    }),
    addProject: (visitor, project) => void items.save(visitor, "project", project),

    materials: (visitor, { projectId, includeRemoved = false } = {}) =>
      items.list(visitor, "material", projectId).filter(material => includeRemoved || !material.removed),
    addMaterial: (visitor, material) =>
      items.save(visitor, "material", { ...material, id: randomUUID(), removed: false, version: 1, addedAt: beijing() }),
    editMaterial(visitor, id, version, patch) {
      return atomic(db, () => {
        const { item } = items.get(visitor, "material", id);
        if (item.version !== version) throw new ConflictError(item);
        return items.save(visitor, "material", { ...item, ...given(patch), version: version + 1 });
      });
    },
    setMaterialRemoved: (visitor, id, removed) => mark(visitor, "material", id, removed),

    knowledge(visitor, projectId) {
      const last = items.list(visitor, "overview", projectId)[0];
      const facts = items.rows(visitor, "fact", projectId);
      return {
        headline: last?.headline ?? null,
        facts: facts.map(row => row.item),
        todos: items.list(visitor, "todo", projectId),
        drafts: items.list(visitor, "draft", projectId),
        changes: items.list(visitor, "change", projectId),
        lastRunAt: last?.lastRunAt ?? null,
        isSample: last?.isSample ?? false,
        isStale: last ? changedSince(visitor, last.basis, facts) : hasMaterial(visitor, projectId),
      };
    },
    saveResult(visitor, projectId, runId, result) {
      atomic(db, () => {
        const run = sql.run.get(runId) as (Basis & { visitor: string }) | undefined;
        if (run && run.visitor !== visitor) return; // 整理期间他清空过数据，这份结果不算数了
        const basis = run?.materials ? { materials: run.materials, edits: run.edits } : items.basis(visitor);
        saveKnowledge(items, visitor, projectId, result, { isSample: false, lastRunAt: beijing(), basis });
        sql.failed.run(JSON.stringify(result.failed), runId);
      });
    },
    // 她自己定了状态，原来"被谁取代、为什么"就不适用了
    editFact: (visitor, id, patch) =>
      edit(visitor, "fact", id, { ...patch, ...(patch.status && { replacedBy: null, reason: null }), confirmedByUser: true }),
    editTodo: (visitor, id, patch) => edit(visitor, "todo", id, { ...patch, editedByUser: true }),
    editDraft: (visitor, id, patch) => edit(visitor, "draft", id, { ...patch, editedByUser: true }),

    people: visitor => items.list(visitor, "person"),
    editPerson: (visitor, id, patch) => edit(visitor, "person", id, patch),
    habits: visitor => items.list(visitor, "habit"),
    addHabit: (visitor, { text, to }) => items.save(visitor, "habit", { id: randomUUID(), text, to, confirmedAt: beijing(), removed: false }),
    setHabitRemoved: (visitor, id, removed) => mark(visitor, "habit", id, removed),

    chat(visitor, projectId) {
      const summary = items.list(visitor, "summary", projectId)[0];
      return { turns: items.list(visitor, "chat", projectId), summary: summary?.text ?? null, summarizedUpTo: summary?.upTo ?? null };
    },
    addChatPair(visitor, question, reply) {
      return atomic(db, () => [question, reply].map(turn => items.save(visitor, "chat", { ...turn, id: randomUUID() })) as [ChatTurn, ChatTurn]);
    },
    // 不走 edit：那样会算成她改过东西，连点"重新整理"就认不出来了
    editChatTurn: (visitor, id, { suggestMaterial }) =>
      atomic(db, () => items.save(visitor, "chat", { ...items.get(visitor, "chat", id).item, suggestMaterial })),
    saveChatSummary: (visitor, projectId, text, upTo) => void items.save(visitor, "summary", { id: projectId, projectId, text, upTo }),

    lookup: openSearch(db, join(dataDir, "product.txt")),
    takeQuota: (visitor, what, count) => takeQuota(db, ownerOf(visitor), what, count),
    spend: yuan => spend(db, yuan),
    close: () => db.close(),
  };
}
