// 在后台整理：从队伍里拿任务，跑一遍流程，存好结果。
import { setTimeout as sleep } from "node:timers/promises";
import { runPipeline } from "../agent/graph";
import type { Job } from "../shared/contracts";
import { beijing } from "../store/time";
import { assistant } from "./assistant";
import { isA } from "./errors";

const HOUR = 3_600_000;
const KEEP_DAYS = 7;
const WAIT_BEFORE_EXIT = 8_000;

async function work({ runId, visitorId, projectId, hooks }: Job): Promise<void> {
  const { store, gate, product, copies } = assistant();
  const { now, pretendPrimaryDown } = store.settings(visitorId, projectId);
  const { facts, todos, drafts } = store.knowledge(visitorId, projectId);
  try {
    const result = await runPipeline({
      runId, visitorId, projectId, product, pretendPrimaryDown,
      now: now ?? beijing(),
      projects: store.projects(visitorId),
      materials: store.materials(visitorId),
      previous: { facts, todos, drafts },
      people: store.people(visitorId),
      habits: store.habits(visitorId).filter(habit => !habit.removed),
    }, {
      ...hooks,
      progress(at) {
        hooks.progress(at);
        copies?.changed(); // 又做完了几块
      },
    }, gate);
    store.saveResult(visitorId, projectId, runId, result);
  } catch (error) {
    if (isA(error, "StoppedError")) throw error;
    console.error(`整理 ${runId} 没做完`, error);
    // 这句会显示在页面上
    throw new Error(isA(error, "ModelsDownError") ? (error as Error).message : "做到一半出了点问题，已经做完的都存着。");
  } finally {
    copies?.changed();
  }
}

/** 服务器启动时调一次：接着做没做完的任务，再定时清掉很久没来的访客 */
export function startWork(): void {
  const { store, queue, copies } = assistant();
  const stop = queue.start(work);
  store.dropOldVisitors(KEEP_DAYS);
  setInterval(() => store.dropOldVisitors(KEEP_DAYS), 6 * HOUR).unref();

  // 重新部署时会收到 SIGTERM：不接新任务，等在途的几块存好再退。没存上的，新程序会重做
  if (!process.env.NEXT_MANUAL_SIG_HANDLE) return;
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, async () => {
      await Promise.race([stop(), sleep(WAIT_BEFORE_EXIT)]);
      await Promise.race([copies?.close(), sleep(WAIT_BEFORE_EXIT)]);
      process.exit(0);
    });
  }
}
