// 另开的那个进程，给 cut.ts 用。参数：资料库、记录文件、怎么跑、断在第几次请求（可以有几处）、有哪些项目
import { setTimeout as sleep } from "node:timers/promises";
import { fakeGate } from "../../src/agent/fake";
import { startRun } from "../../src/server/runs";
import { VISITOR } from "./bulk";
import { noteAsked, noteCut, noteGoOn, savedPieces, type Way } from "./cut";
import { isWorking, openBackend } from "./room";

const [file, log, way, cutAt, projects] = process.argv.slice(2) as [string, string, Way, string, string];
const cuts = cutAt.split(",").filter(Boolean).map(Number);
const ids = projects.split(",");
let sent = 0;

const gate = fakeGate({
  latency: 20, timeoutMs: 60_000,
  faults(q) {
    sent++;
    noteAsked(log, q.step, q.system + q.user);
    // 到了要断的地方，喊外面来强制结束
    if (way === "强制结束再接着做" && sent === cuts[0]) process.send!("到了");
    return null;
  },
});
// 进程被杀了，别的进程要等它多久没报到才接手。平时是 15 秒，测试里等不起
const { queue, close } = openBackend(file, gate, { heartbeatMs: 100, staleMs: 1_500 });

const latest = () => ids.map(id => queue.latest(VISITOR, id)!);
async function until(ready: () => boolean): Promise<void> {
  while (!ready()) await sleep(5);
}

// 头一个进程点整理；接手的进程不用点，它自己会把没做完的捡起来
if (!queue.latest(VISITOR, ids[0]!)) for (const id of ids) startRun(VISITOR, id);

if (way === "点停止再继续") for (const at of cuts) {
  await until(() => sent >= at || !latest().some(isWorking));
  const working = latest().filter(isWorking);
  if (!working.length) break;
  for (const run of working) queue.stop(VISITOR, run.id);
  noteCut(log, sent - savedPieces(file));
  // 在路上的几十毫秒就做完了。多等一会儿，看会不会又冒出新的请求
  await sleep(500);
  noteGoOn(log);
  for (const run of working) queue.resume(VISITOR, run.id);
}

await until(() => !latest().some(isWorking));
const failed = latest().find(run => run.state !== "完成");
if (failed) console.error(`${failed.projectId} ${failed.state} ${failed.error ?? ""}`);
await close();
process.exit(failed ? 1 : 0);
