// 存一次整理的结果，同时保住林可的改动。
import { randomUUID } from "node:crypto";
import type { PipelineResult } from "../shared/contracts";
import type { Draft, Fact, Person, Todo } from "../shared/types";
import type { Basis, Items, Kinds, Row } from "./items";

export interface About {
  isSample: boolean;
  lastRunAt: string | null;
  /** 这次整理开始时的情况 */
  basis: Basis;
}

export function saveKnowledge(items: Items, visitor: string, projectId: string, result: PipelineResult, about: About): void {
  const replace = <K extends "fact" | "todo" | "draft" | "change">(kind: K, rows: Row<Kinds[K]>[]) => {
    const byId = new Map(rows.filter(row => row.item.projectId === projectId).map(row => [row.item.id, row]));
    items.replace(visitor, kind, projectId, [...byId.values()]);
  };
  replace("fact", keepFacts(result.facts, items.rows(visitor, "fact", projectId), about.basis.edits));
  replace("todo", keepEdits(result.todos, items.rows(visitor, "todo", projectId).filter(row => row.item.editedByUser), SAME_TODO));
  replace("draft", keepEdits(result.drafts, items.rows(visitor, "draft", projectId).filter(row => row.item.editedByUser), SAME_DRAFT));
  replace("change", result.changes.map(fresh));
  savePeople(items, visitor, projectId, result.people);
  assignMaterials(items, visitor, result.assigned);
  items.save(visitor, "overview", { id: projectId, projectId, headline: result.headline, ...about });
}

const fresh = <T>(item: T): Row<T> => ({ item, patch: null, edited: null });

// ---------- 怎样算同一条 ----------

type Same<T> = (a: T, b: T) => boolean;
const sameId = (a: { id: string }, b: { id: string }) => a.id === b.id;
/** 待办只认 key：模型每次的说法和编号都可能变 */
const SAME_TODO: Same<Todo>[] = [(a, b) => sameId(a, b) && a.key === b.key, (a, b) => a.key === b.key];
const SAME_DRAFT: Same<Draft>[] = [sameId, (a, b) => a.to === b.to && a.kind === b.kind && a.body === b.body];
const SAME_FACT: Same<Fact>[] = [sameId, (a, b) => a.subject === b.subject && a.statement === b.statement];

/** 她改过的几项用她的，其余用新的。没记下改了哪几项，就整条用她的 */
const herFields = <T extends { id: string }>(next: T, mine: Row<T>): T => ({ ...next, ...(mine.patch ?? mine.item), id: next.id });

/** 把她改过的放回新结果里。新结果里没有的，原样补回去 */
function keepEdits<T extends { id: string }>(next: T[], hers: Row<T>[], same: Same<T>[], merge = herFields<T>): Row<T>[] {
  const rows = next.map(fresh);
  for (const mine of hers) {
    const found = same.map(test => rows.findIndex(row => test(row.item, mine.item))).find(at => at >= 0);
    if (found !== undefined) rows[found] = { ...mine, item: merge(rows[found]!.item, mine) };
    else if (rows.some(row => sameId(row.item, mine.item))) rows.push({ ...mine, item: { ...mine.item, id: randomUUID() } });
    else rows.push(mine);
  }
  return rows;
}

/** 她确认过的结论整条以她为准。只听结果一件事：新材料和她说的冲突，标成"待确认" */
function keepFacts(next: Fact[], old: Row<Fact>[], editsAtStart: number): Row<Fact>[] {
  const hers = old.filter(row => row.item.confirmedByUser);
  const rows = keepEdits(next, hers, SAME_FACT, (found, mine) => {
    const kept = { ...mine.item, id: found.id };
    const conflict = found.confirmedByUser && found.status === "待确认";
    const editedSince = (mine.edited ?? 0) > editsAtStart; // 整理期间她又改过，结果看到的是旧的
    return conflict && !editedSince ? { ...kept, status: found.status, reason: found.reason } : kept;
  });
  // 一件事最多一条"有效"：有她改过的，就听她的，别的先放"待确认"。她自己有两条的，听后改的那条
  const herWord = rows.filter(({ item }) => item.confirmedByUser && item.status === "有效").sort((a, b) => (b.edited ?? 0) - (a.edited ?? 0));
  for (const mine of herWord.filter((row, i) => herWord.findIndex(({ item }) => item.subject === row.item.subject) === i))
    for (const row of rows)
      if (row !== mine && row.item.subject === mine.item.subject && row.item.status === "有效")
        row.item = { ...row.item, status: "待确认", reason: "这件事手动改过，先以改过的为准" };
  return rows;
}

/** 一个人可能在好几个项目里：只动他和这个项目的关系，别的项目不受影响 */
function savePeople(items: Items, visitor: string, projectId: string, next: Person[]): void {
  const before = new Map(items.rows(visitor, "person").map(row => [row.item.id, row]));
  for (const person of next) {
    const old = before.get(person.id);
    const elsewhere = old?.item.projectIds.filter(id => id !== projectId) ?? [];
    const projectIds = [...new Set([...elsewhere, ...person.projectIds])];
    items.save(visitor, "person", { ...person, ...old?.patch, projectIds }, old?.patch, old?.edited);
    before.delete(person.id);
  }
  // 剩下的是这次没提到的人：不再算这个项目的。哪个项目都不在了、她也没改过，就不留
  for (const { item, patch, edited } of before.values()) {
    if (!item.projectIds.includes(projectId)) continue;
    const projectIds = item.projectIds.filter(id => id !== projectId);
    if (projectIds.length || patch) items.save(visitor, "person", { ...item, projectIds }, patch, edited);
    else items.remove(visitor, "person", item.id);
  }
}

/** 只给还没分项目的材料分。已经在某个项目里的不动，那可能是她自己选的 */
function assignMaterials(items: Items, visitor: string, assigned: PipelineResult["assigned"]): void {
  const projectOf = new Map(assigned.map(a => [a.materialId, a.projectId]));
  for (const material of items.list(visitor, "material")) {
    const projectId = projectOf.get(material.id);
    if (projectId && material.projectId === null) items.save(visitor, "material", { ...material, projectId });
  }
}
