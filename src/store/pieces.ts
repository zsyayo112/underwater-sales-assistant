// 一小块一小块地做，每块只做一次。
// key 由内容算出来，做完就存：停止、断电、去掉再恢复，再来时直接用存好的。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { StoppedError } from "../shared/contracts";

/** 这个进程正在跑的一次整理 */
export interface Run {
  id: string;
  visitor: string;
  project: string;
  stop: AbortController;
}

export interface Limits {
  /** 全站同时最多几个 */
  total: number;
  /** 一个访客同时最多几个 */
  perVisitor: number;
}

/** 按名字认，不用 instanceof：打包以后同一个类可能有两份 */
export const isStopped = (error: unknown): boolean => (error as Error | undefined)?.name === "StoppedError";

/** 下一个轮到谁：谁手上在做的少就先给谁，一样多就先来的先。名额满了，或者都到了个人上限，就谁也不给 */
export function nextInLine<T extends { visitor: string }>(waiting: Iterable<T>, doing: { visitor: string }[], limits: Limits): T | undefined {
  if (doing.length >= limits.total) return undefined;
  const busy = new Map<string, number>();
  for (const { visitor } of doing) busy.set(visitor, (busy.get(visitor) ?? 0) + 1);
  let next: T | undefined;
  let fewest = limits.perVisitor;
  for (const one of waiting) {
    const count = busy.get(one.visitor) ?? 0;
    if (count >= fewest) continue;
    next = one;
    fewest = count;
  }
  return next;
}

interface Doing {
  visitor: string;
  run: Run;
  saved: Promise<void>;
}

interface Waiting {
  visitor: string;
  run: Run;
  /** 轮到了，开始做 */
  start(): void;
  /** 不用等了，回去重新看一遍 */
  wake(): void;
}

/** 示例材料预先跑好的小块，谁都能用：第一次点"重新整理"，没变过的材料就不用再问模型 */
function readPrepared(folder: string): Map<string, string> {
  const files = existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith(".pieces.json")) : [];
  const all = files.flatMap(name => Object.entries(JSON.parse(readFileSync(join(folder, name), "utf8")) as Record<string, unknown>));
  return new Map(all.map(([key, result]) => [key, JSON.stringify(result)]));
}

/** me 是这个进程的名字；stillOn 告诉我们这次整理还要不要往下做 */
export function openPieces(db: DatabaseSync, me: string, limits: Limits, checkEveryMs: number, preparedIn: string, stillOn: (run: Run) => boolean) {
  const prepared = readPrepared(preparedIn);
  const look = db.prepare(`
    select result, owner <> $me and owner in (select worker from alive) as elsewhere
    from piece where visitor = $visitor and key = $key`);
  // 没人做过，或者做的人已经不在了，才归我
  const claim = db.prepare(`
    insert into piece(visitor, key, owner) values($visitor, $key, $me)
    on conflict(visitor, key) do update set owner = excluded.owner
    where result is null and (owner = excluded.owner or owner not in (select worker from alive))`);
  const save = db.prepare("update piece set result = $result, owner = null where visitor = $visitor and key = $key and result is null");
  const letGo = db.prepare("delete from piece where visitor = $visitor and key = $key and owner = $me and result is null");

  /** 这个进程正在做的，和在等名额的 */
  const doing = new Map<string, Doing>();
  const waiting = new Set<Waiting>();

  function pump(): void {
    for (let next; (next = nextInLine(waiting, [...doing.values()], limits)); ) {
      waiting.delete(next);
      next.start();
    }
  }

  async function makeAndSave(visitor: string, key: string, make: () => Promise<unknown>): Promise<void> {
    try {
      const value = await make();
      save.run({ visitor, key, result: JSON.stringify(value ?? null) });
    } catch (error) {
      letGo.run({ visitor, key, me }); // 没做成，下次可以重做
      throw error;
    }
  }

  function begin(run: Run, id: string, key: string, make: () => Promise<unknown>): Promise<void> {
    const { visitor } = run;
    // 等名额的时候，可能已经停了，也可能同一块有人开始做了
    if (!stillOn(run) || doing.has(id) || !claim.run({ visitor, key, me }).changes) return Promise.resolve();
    const saved = Promise.resolve().then(() => makeAndSave(visitor, key, make)).finally(() => {
      doing.delete(id);
      pump();
    });
    doing.set(id, { visitor, run, saved });
    return saved;
  }

  /** 每次醒来都从头看一遍：等的时候，可能别人已经做完了，也可能停了 */
  async function once<T>(run: Run, key: string, make: () => Promise<T>): Promise<T> {
    const id = JSON.stringify([run.visitor, key]);
    for (;;) {
      if (!stillOn(run)) throw new StoppedError("整理停了");
      const ready = prepared.get(key);
      if (ready !== undefined) return JSON.parse(ready) as T;
      const piece = look.get({ visitor: run.visitor, key, me }) as { result: string | null; elsewhere: number | null } | undefined;
      if (piece?.result) return JSON.parse(piece.result) as T; // 第一次也用存下来的那份，免得和接着跑时拿到的不一样
      const same = doing.get(id);
      if (same) await same.saved.catch(error => { if (!isStopped(error)) throw error; }); // 同一块正在做，等它，不再发一次
      else if (piece?.elsewhere) await sleep(checkEveryMs); // 另一个进程正在做，过一会儿再看
      else await new Promise<void>((wake, fail) => {
        waiting.add({ visitor: run.visitor, run, wake, start: () => void begin(run, id, key, make).then(wake, fail) });
        pump();
      });
    }
  }

  return {
    once,
    /** 还在等名额的不再开始；在途的不打断 */
    cancel(run: Run): void {
      for (const one of [...waiting].filter(w => w.run === run)) {
        waiting.delete(one);
        one.wake();
      }
    },
    /** 等在途的都存好 */
    async settled(run: Run): Promise<void> {
      await Promise.allSettled([...doing.values()].filter(d => d.run === run).map(d => d.saved));
    },
  };
}
