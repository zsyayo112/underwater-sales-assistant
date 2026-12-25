// 点"重新整理"以后
import type { StartRunResult } from "../shared/api";
import { assistant } from "./assistant";
import { Refusal } from "./errors";

export function startRun(visitor: string, projectId: string): StartRunResult {
  const { store, queue } = assistant();
  // 新建的空项目不跑：别的项目的材料再多，也整理不出它的事
  if (!store.materials(visitor).some(({ projectId: at }) => at === projectId || at === null)) throw new Refusal("bad_input", "这个项目还没有材料，先加一份。");

  // 先看次数，不扣：连点、或者排不进去，都不该算一次
  const quota = store.takeQuota(visitor, "整理", 0);
  if (!quota.ok) {
    const last = queue.latest(visitor, projectId);
    if (last && ["排队", "在跑"].includes(last.state)) return { run: last, reused: true };
    throw new Refusal("too_many", quota.message!);
  }
  const result = queue.enqueue(visitor, projectId);
  if ("full" in result) throw new Refusal("too_many", "现在用的人太多，排不进去了。先看现在的结果，过几分钟再点。");
  if (!result.reused) store.takeQuota(visitor, "整理");
  return result;
}
