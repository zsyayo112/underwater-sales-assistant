// 前三个测试的台子：另开一个资料库，接上网站后端那一套（排队、流程、提问），用完就删。
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { useAssistant } from "../../src/server/assistant";
import { startRun } from "../../src/server/runs";
import { startWork } from "../../src/server/work";
import type { ModelGate, Queue, Store } from "../../src/shared/contracts";
import type { RunView } from "../../src/shared/types";
import { openStore } from "../../src/store/db";
import { openQueue, type QueueOptions } from "../../src/store/queue";

export interface Room {
  store: Store;
  queue: Queue;
  close(): Promise<void>;
}

export function tempFolder(): { path: string; remove(): void } {
  const path = join(".data", "tmp", "eval", `hard-${randomUUID()}`);
  mkdirSync(path, { recursive: true });
  return { path, remove: () => rmSync(path, { recursive: true, force: true, maxRetries: 5 }) };
}

/** 网站的后端，只换了资料库放哪里、用哪个闸口 */
export function openBackend(file: string, gate: ModelGate, options: Partial<QueueOptions> = {}): Room {
  // 测试要连着点很多次。用到的时候才读，所以现在改就行
  for (const name of ["RUNS_PER_HOUR", "RUNS_PER_DAY", "ASKS_PER_HOUR", "ASKS_PER_DAY"]) process.env[name] = "1000000";
  const store = openStore(file);
  // 不用示例材料预先跑好的小块：那样省下来的请求，不是这次跑出来的
  const queue = openQueue(file, { preparedFile: "", ...options });
  let finish = async () => {};
  const shared: Queue = { ...queue, start: work => (finish = queue.start(work)) };
  useAssistant({ store, queue: shared, gate, product: readFileSync("data/product.txt", "utf8") });
  startWork();
  return {
    store, queue: shared,
    async close() {
      await finish();
      store.close();
      queue.close();
    },
  };
}

export function openRoom(gate: ModelGate): Room {
  const folder = tempFolder();
  const room = openBackend(join(folder.path, "test.db"), gate);
  return {
    ...room,
    async close() {
      await room.close();
      folder.remove();
    },
  };
}

export const isWorking = (run: RunView) => run.state === "排队" || run.state === "在跑";

/** 一个项目的一次整理 */
export interface Finished {
  projectId: string;
  /** 从点下去到做完 */
  seconds: number;
  state: RunView["state"];
  error: string | null;
  /** 做到一半出错、点"继续"接上了几次 */
  resumed: number;
  /** 没读成的材料 */
  failed: RunView["failed"];
}

const MOST_RESUMES = 2;

/** 一起点"重新整理"，等全部做完。中途出错就照页面的办法点"继续"，最多两次 */
export async function organize({ queue }: Room, visitor: string, projectIds: string[], tell?: (done: number) => void): Promise<Finished[]> {
  const clicked = performance.now();
  let done = 0;
  return Promise.all(projectIds.map(async (projectId): Promise<Finished> => {
    let run = startRun(visitor, projectId).run;
    let resumed = 0;
    for (;;) {
      if (run.state === "出错" && resumed < MOST_RESUMES) {
        resumed++;
        queue.resume(visitor, run.id);
      } else if (!isWorking(run)) break;
      await sleep(100);
      run = queue.get(visitor, run.id)!;
    }
    tell?.(++done);
    return { projectId, seconds: secondsSince(clicked), state: run.state, error: run.error, resumed, failed: run.failed };
  }));
}

export const secondsSince = (start: number) => Math.round((performance.now() - start) / 100) / 10;
