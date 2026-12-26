// 所有内容都从这里存取。每个方法都要给访客编号，所以串不到别人那里。
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { VisitorSettings } from "../shared/contracts";
import type { Change, ChatTurn, Draft, Fact, Habit, Material, Person, Project, Todo } from "../shared/types";
import { searchable } from "./search";

/** 每一类里存的是什么 */
export interface Kinds {
  project: Project;
  material: Material;
  fact: Fact;
  todo: Todo;
  draft: Draft;
  change: Change;
  person: Person;
  habit: Habit;
  chat: ChatTurn;
  /** 每个访客一条 */
  settings: VisitorSettings & { id: string };
  /** 他自己建的项目把"现在"拨到了几点，id 就是项目编号。没拨过、用真实时间的，没有这一条 */
  clock: { id: string; projectId: string; now: string };
  /** 下面两类每个项目一条，id 就是项目编号 */
  overview: { id: string; projectId: string; headline: string | null; lastRunAt: string | null; isSample: boolean; basis: Basis };
  summary: { id: string; projectId: string; text: string; upTo: string };
}

/** 一次整理是照着什么做的。拿它和现在比，就知道结果旧没旧 */
export interface Basis {
  /** 有哪些材料、各是第几版，记了哪些习惯，算成一个指纹 */
  materials: string;
  /** 林可改到第几次了 */
  edits: number;
}

/** 一条内容，连同林可改过它哪几项、是她的第几次改动 */
export interface Row<T> {
  item: T;
  patch: Partial<T> | null;
  edited: number | null;
}

/** 这个访客没有这条内容。编号也可能是别人的，但不说破 */
export class NotFoundError extends Error {
  override name = "NotFoundError";
  constructor() {
    super("找不到这条内容，可能已经清空了");
  }
}

/** 变了就要重新整理的那部分：材料看版本；习惯、项目、设置、时间看内容；别的只看她改成了什么。去掉的材料和习惯不算 */
function stampOf<K extends keyof Kinds>(kind: K, item: Kinds[K], patch: Partial<Kinds[K]> | null): string | null {
  if ((kind === "material" || kind === "habit") && (item as Material | Habit).removed) return null;
  if (kind === "material") return String((item as Material).version);
  if (kind === "habit" || kind === "project" || kind === "settings" || kind === "clock") return JSON.stringify(item);
  return patch && JSON.stringify(patch);
}

export type Items = ReturnType<typeof openItems>;

/** 一个项目的记录超过 many 条才放进词表。平时一条条看就够快；人人都放，存一次要多花二十多毫秒 */
export function openItems(db: DatabaseSync, many = 5_000) {
  const ofVisitor = db.prepare("select body, patch, edited from item where visitor = ? and kind = ? order by n");
  const ofProject = db.prepare("select body, patch, edited from item where visitor = ? and kind = ? and project = ? order by n");
  const one = db.prepare("select body, patch, edited from item where visitor = ? and kind = ? and id = ?");
  const insert = db.prepare(`
    insert into item(visitor, kind, id, project, readers, indexed, stamp, edited, patch, body, words)
    values($visitor, $kind, $id, $project, $readers, $indexed, $stamp, $edited, $patch, $body, $words)`);
  const upsert = db.prepare(`
    insert into item(visitor, kind, id, project, readers, stamp, edited, patch, body, words)
    values($visitor, $kind, $id, $project, $readers, $stamp, $edited, $patch, $body, $words)
    on conflict(visitor, kind, id) do update set project = excluded.project, readers = excluded.readers, stamp = excluded.stamp,
      edited = excluded.edited, patch = excluded.patch, body = excluded.body, words = excluded.words`);
  const lastEdit = db.prepare("select coalesce(max(edited), 0) as edits from item where visitor = ? and edited is not null");
  // 材料排在前面：一条习惯也没记过的，指纹和以前只算材料时一样，老访客的结果不会一下子全变旧
  const materialsNow = db.prepare("select id, stamp from item where visitor = ? and kind in ('material', 'habit') and stamp is not null order by kind desc, id");
  const inputsNow = db.prepare("select kind, id, stamp from item where visitor = ? and stamp is not null order by kind, id");
  const removeOne = db.prepare("delete from item where visitor = ? and kind = ? and id = ?");
  const removeProject = db.prepare("delete from item where visitor = ? and kind = ? and project = ?");
  // 存完再一次写进词表。存一条写一条的话，每条都要落一次盘，两万条要多花好几秒
  const fillIndex = db.prepare(`
    insert into word_index(rowid, words, readers)
    select n, words, readers from item where visitor = ? and kind = 'fact' and project = ?`);

  const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

  /** 林可改到第几次了。数次数，不看时间：同一毫秒里也分得清先后 */
  const edits = (visitor: string) => lastEdit.get(visitor)!.edits as number;

  const read = <T>(raw: unknown): Row<T> => {
    const { body, patch, edited } = raw as { body: string; patch: string | null; edited: number | null };
    return { item: JSON.parse(body), patch: patch && JSON.parse(patch), edited } as Row<T>;
  };

  const write = <K extends keyof Kinds>(visitor: string, kind: K, { item, patch, edited }: Row<Kinds[K]>) => ({
    visitor,
    kind,
    id: item.id,
    project: (item as { projectId?: string | null }).projectId ?? null,
    ...searchable(kind, item),
    stamp: stampOf(kind, item, patch),
    edited,
    patch: patch && JSON.stringify(patch),
    body: JSON.stringify(item),
  });

  function rows<K extends keyof Kinds>(visitor: string, kind: K, projectId?: string): Row<Kinds[K]>[] {
    const found = projectId === undefined ? ofVisitor.all(visitor, kind) : ofProject.all(visitor, kind, projectId);
    return found.map(raw => read<Kinds[K]>(raw));
  }

  return {
    edits,
    basis: (visitor: string): Basis => ({ materials: hash(materialsNow.all(visitor)), edits: edits(visitor) }),
    /** 材料、设置、习惯，和她改过的每一处。都没变，再点整理就是连点 */
    inputs: (visitor: string): string => hash(inputsNow.all(visitor)),
    rows,
    list: <K extends keyof Kinds>(visitor: string, kind: K, projectId?: string): Kinds[K][] => rows(visitor, kind, projectId).map(row => row.item),
    get<K extends keyof Kinds>(visitor: string, kind: K, id: string): Row<Kinds[K]> {
      const raw = one.get(visitor, kind, id);
      if (!raw) throw new NotFoundError();
      return read<Kinds[K]>(raw);
    },
    /** 没有就加上，有就换掉 */
    save<K extends keyof Kinds>(visitor: string, kind: K, item: Kinds[K], patch: Partial<Kinds[K]> | null = null, edited: number | null = null): Kinds[K] {
      upsert.run(write(visitor, kind, { item, patch, edited }));
      return item;
    },
    /** 把一个项目里这一类的全部换掉。编号和别的项目撞上了就报错，不会悄悄盖掉那边的 */
    replace<K extends keyof Kinds>(visitor: string, kind: K, projectId: string, all: Row<Kinds[K]>[]): void {
      removeProject.run(visitor, kind, projectId);
      const indexed = kind === "fact" && all.length > many ? 1 : 0;
      for (const row of all) insert.run({ ...write(visitor, kind, row), indexed });
      if (indexed) fillIndex.run(visitor, projectId);
    },
    remove(visitor: string, kind: keyof Kinds, id: string): void {
      removeOne.run(visitor, kind, id);
    },
  };
}
