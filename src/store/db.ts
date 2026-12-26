// 资料库：材料、整理出来的结果、记住的东西，都从这里存取。
// 每个方法都带访客编号，谁也看不到别人的。
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { ConflictError, type Store, type VisitorSettings } from "../shared/contracts";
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
    // 不属于哪个项目的，例如习惯、还没分到项目的材料，loose 是 1 才一起删。项目和人另外管
    dropOthers: db.prepare(`
      delete from item where visitor = $visitor and kind not in ('project', 'person')
        and iif(project is null, $loose, project not in (select value from json_each($kept)))`),
    dropPieces: db.prepare("delete from piece where visitor = ?"),
    dropLogs: db.prepare("delete from job_log where job in (select id from job where visitor = ? and project not in (select value from json_each(?)))"),
    dropQuota: db.prepare("delete from quota where who = ?"),
    voidJobs: db.prepare("update job set visitor = '', state = '停了' where visitor = ? and project not in (select value from json_each(?))"),
    sweepJobs: db.prepare("delete from job where visitor = '' and (owner is null or owner not in (select worker from alive))"),
    run: db.prepare("select visitor, materials, edits from job where id = ?"),
    failed: db.prepare("update job set failed = ? where id = ?"),
  };

  /** 这几个项目以外的整理都不算数了：正在跑的，结果不会再存进来 */
  function dropJobs(visitor: string, kept: string[] = []): void {
    sql.dropLogs.run(visitor, JSON.stringify(kept));
    sql.voidJobs.run(visitor, JSON.stringify(kept));
    sql.sweepJobs.run();
  }

  /** 删掉他的一切 */
  function forget(visitor: string): void {
    sql.dropItems.run(visitor);
    sql.dropPieces.run(visitor);
    dropJobs(visitor);
  }

  /** 只留下这几个项目里的东西。loose 是说，不属于哪个项目的也不留 */
  function keepOnly(visitor: string, kept: string[], { loose }: { loose: boolean }): void {
    sql.dropOthers.run({ visitor, kept: JSON.stringify(kept), loose: Number(loose) });
    for (const { item, patch, edited } of items.rows(visitor, "person")) {
      const projectIds = item.projectIds.filter(id => kept.includes(id));
      if (projectIds.length || (!loose && !item.projectIds.length)) items.save(visitor, "person", { ...item, projectIds }, patch, edited);
      else items.remove(visitor, "person", item.id);
    }
    dropJobs(visitor, kept);
  }

  /** 示例项目以外的，都是他自己建的 */
  const isOwn = (visitor: string, projectId: string) => projectId !== sampleProject(visitor, dataDir).id;

  /** 林可改了几项：照改，并记下改了哪几项，下次整理不盖掉 */
  function change<K extends keyof Kinds>(visitor: string, kind: K, id: string, changes: Partial<Kinds[K]>): Kinds[K] {
    const { item, patch } = items.get(visitor, kind, id);
    const changed = given(changes);
    return items.save(visitor, kind, { ...item, ...changed }, { ...patch, ...changed }, items.edits(visitor) + 1);
  }
  const edit: typeof change = (...how) => atomic(db, () => change(...how));

  /** 去掉只是打个记号，随时能恢复 */
  function mark<K extends "material" | "habit">(visitor: string, kind: K, id: string, removed: boolean): Kinds[K] {
    return atomic(db, () => items.save(visitor, kind, { ...items.get(visitor, kind, id).item, removed }));
  }

  /** 上次整理开始以后，材料变过没有，习惯记过、去掉过没有，她改过结论没有。只看这几样：勾待办、拨时间不会让结果变旧 */
  const changedSince = (visitor: string, basis: Basis, facts: Row<Fact>[]) =>
    items.basis(visitor).materials !== basis.materials || facts.some(({ edited }) => edited !== null && edited > basis.edits);

  /** 这个项目有没有材料：它自己的，和还没分到项目的 */
  const hasMaterial = (visitor: string, projectId: string) =>
    items.list(visitor, "material").some(m => !m.removed && (m.projectId === projectId || m.projectId === null));

  /** 自己建的项目，"现在"各是各的，没拨过就是真实时间；示例项目用这间屋子的。别的设置都是一份 */
  const settings = (visitor: string, projectId?: string) => {
    const { now = null, pretendPrimaryDown = false } = items.list(visitor, "settings")[0] ?? {};
    const own = projectId !== undefined && isOwn(visitor, projectId);
    return { now: own ? (items.list(visitor, "clock", projectId)[0]?.now ?? null) : now, pretendPrimaryDown };
  };

  /** 顺手记下她改到第几次了：删掉项目以后这个数不能变小，不然以后改的会被当成整理以前改的 */
  const keepSettings = (visitor: string, shared: VisitorSettings, edits = items.edits(visitor)) =>
    void items.save(visitor, "settings", { id: "settings", ...shared }, null, edits);

  return {
    openVisitor(visitor) {
      return atomic(db, () => {
        const isNew = Boolean(sql.arrive.run(visitor, Date.now()).changes);
        if (isNew) fillSample(items, visitor, dataDir);
        else sql.seen.run(Date.now(), visitor);
        return { isNew };
      });
    },
    // 他自己建的项目留着：那是另外的事，"恢复示例"没说要删它。它的"现在"回到真实时间
    resetVisitor(visitor) {
      atomic(db, () => {
        const edits = items.edits(visitor);
        const own = items.list(visitor, "project").map(({ id }) => id).filter(id => isOwn(visitor, id));
        keepOnly(visitor, own, { loose: true });
        for (const id of own) items.remove(visitor, "clock", id);
        sql.dropPieces.run(visitor);
        fillSample(items, visitor, dataDir);
        keepSettings(visitor, settings(visitor), edits);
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
    saveSettings(visitor, patch, projectId) {
      return atomic(db, () => {
        const { now, ...others } = patch;
        const own = projectId !== undefined && isOwn(visitor, projectId);
        if (own && now) items.save(visitor, "clock", { id: projectId, projectId, now });
        if (own && now === null) items.remove(visitor, "clock", projectId);
        keepSettings(visitor, { ...settings(visitor), ...given(own ? others : patch) });
        return settings(visitor, projectId);
      });
    },

    projects: visitor => items.list(visitor, "project"),
    everyProject: visitor => roomsOf(ownerOf(visitor)).flatMap(room => {
      const projects = items.list(room, "project");
      return (projects.length ? projects : [sampleProject(room, dataDir)]).map(project => ({ room, project }));
    }),
    addProject: (visitor, project) => void items.save(visitor, "project", project),
    removeProject(visitor, projectId) {
      return atomic(db, () => {
        items.get(visitor, "project", projectId); // 没有这个项目，就在这里报错
        if (!isOwn(visitor, projectId)) return false;
        const edits = items.edits(visitor);
        items.remove(visitor, "project", projectId);
        keepOnly(visitor, items.list(visitor, "project").map(({ id }) => id), { loose: false });
        keepSettings(visitor, settings(visitor), edits);
        return true;
      });
    },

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
    editFact: (visitor, id, patch) => atomic(db, () => {
      const saved = change(visitor, "fact", id, { ...patch, ...(patch.status && { replacedBy: null, reason: null }), confirmedByUser: true });
      // 一件事最多一条"有效"。她定了这一条，原来那条就不算了，也算是她定的，再整理时不会又变回来
      const others = patch.status === "有效" ? items.list(visitor, "fact", saved.projectId).filter(one => one.id !== id && one.subject === saved.subject && one.status === "有效") : [];
      for (const { id: old } of others) change(visitor, "fact", old, { status: "已过时", replacedBy: id, reason: "这件事手动改过，以改过的为准", confirmedByUser: true });
      return saved;
    }),
    editTodo: (visitor, id, patch) => edit(visitor, "todo", id, { ...patch, editedByUser: true }),
    editDraft: (visitor, id, patch) => edit(visitor, "draft", id, { ...patch, editedByUser: true }),

    people: visitor => items.list(visitor, "person"),
    editPerson: (visitor, id, patch) => edit(visitor, "person", id, patch),
    habits: visitor => items.list(visitor, "habit"),
    // 同一句已经记过，就还是那一条；去掉过的，恢复它
    addHabit: (visitor, { text, to }) => atomic(db, () => {
      const same = items.list(visitor, "habit").filter(habit => habit.text.trim() === text.trim() && habit.to === to);
      const known = same.find(habit => !habit.removed) ?? same[0];
      if (known) return known.removed ? items.save(visitor, "habit", { ...known, removed: false }) : known;
      return items.save(visitor, "habit", { id: randomUUID(), text, to, confirmedAt: beijing(), removed: false });
    }),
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
