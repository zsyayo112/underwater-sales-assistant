// 把示例材料用真的模型预先跑一遍：npm run prerun -- scene-b [放到哪个文件夹]
// 一次跑一场。产出两份，都放在 data/prerun：
//   scene-b.json         新访客一打开就看到的结果
//   scene-b.pieces.json  每一小块的结果。第一次点"重新整理"，没变过的材料就不用再问模型
// 走的是和线上一样的资料库、排队和流程。FAKE_MODEL=1 时用假模型试脚本，结果默认放到 .data/tmp/prerun。
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { fakeGate } from "../src/agent/fake";
import { openGate } from "../src/agent/model";
import { useAssistant } from "../src/server/assistant";
import { startWork } from "../src/server/work";
import type { RunView } from "../src/shared/types";
import { openStore } from "../src/store/db";
import { openQueue } from "../src/store/queue";
import { roomsOf, SAMPLES } from "../src/store/seed";
import { beijing } from "../src/store/time";

const fake = process.env.FAKE_MODEL === "1";
const [scene, out = fake ? join(".data", "tmp", "prerun") : join("data", "prerun")] = process.argv.slice(2);
const nth = SAMPLES.findIndex(name => name === scene);
if (nth < 0) {
  console.error(`要跑哪一场？${SAMPLES.join("、")}，选一个写在后面`);
  process.exit(1);
}
const room = join(".data", "tmp", `prerun-${process.pid}`);
const file = join(room, "assistant.db");

// 示例材料单独放一份，不带上次预先跑好的结果：每次都从头跑
for (const part of [scene!, "product.txt"]) cpSync(join("data", part), join(room, "data", part), { recursive: true });
const store = openStore(file, { dataDir: join(room, "data") });
const queue = openQueue(file, { preparedIn: "" });
useAssistant({ store, queue, gate: fake ? fakeGate() : openGate(), product: readFileSync("data/product.txt", "utf8") });
startWork();

const VISITOR = roomsOf("prerun")[nth]!;
store.openVisitor(VISITOR);
const project = store.projects(VISITOR)[0]!.id;

async function runOnce(): Promise<RunView> {
  const began = Date.now();
  const answer = queue.enqueue(VISITOR, project);
  if ("full" in answer) throw new Error("排满了");
  for (;;) {
    await sleep(100);
    const run = queue.get(VISITOR, answer.run.id)!;
    if (run.state === "排队" || run.state === "在跑") continue;
    const asked = run.log.filter(entry => entry.model);
    const retried = asked.filter(entry => entry.tries > 1 || entry.usedFallback).length;
    console.log(`${run.state}：问了模型 ${asked.length} 次，重试或换备用 ${retried} 次，用了 ${((Date.now() - began) / 1000).toFixed(1)} 秒${run.error ? `。${run.error}` : ""}`);
    for (const model of new Set(asked.map(entry => entry.model))) {
      const sum = (part: "input" | "cached" | "output") => asked.filter(entry => entry.model === model).reduce((all, entry) => all + (entry.tokens?.[part] ?? 0), 0);
      console.log(`  ${model}：输入 ${sum("input")}（其中 ${sum("cached")} 按缓存价），输出 ${sum("output")}`);
    }
    if (run.state !== "完成") throw new Error("没跑完");
    return run;
  }
}

try {
  const run = await runOnce();
  const { headline, facts, todos, drafts, changes } = store.knowledge(VISITOR, project);
  const result = { at: beijing(), headline, assigned: [], facts, todos, drafts, people: store.people(VISITOR), changes, failed: run.failed };

  // 什么都没变，再整理一次：应该一次模型都不用问，结果也一样
  const again = await runOnce();
  const asked = again.log.filter(entry => entry.model).length;
  const after = store.knowledge(VISITOR, project);
  const same = JSON.stringify([after.headline, after.facts, after.todos, after.drafts]) === JSON.stringify([headline, facts, todos, drafts]);
  console.log(asked ? `注意：没有新材料，再整理一次还是问了模型 ${asked} 次` : "再整理一次，没有再问模型");
  console.log(same ? "两次的结果一样" : "注意：两次的结果不一样");

  const db = new DatabaseSync(file, { readOnly: true });
  const pieces = db.prepare("select key, result from piece where result is not null order by key").all() as { key: string; result: string }[];
  db.close();
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `${scene}.json`), JSON.stringify(result, null, 1) + "\n");
  writeFileSync(join(out, `${scene}.pieces.json`), JSON.stringify(Object.fromEntries(pieces.map(p => [p.key, JSON.parse(p.result)])), null, 1) + "\n");
  console.log(`存好了：${facts.length} 条结论，${todos.length} 件待办，${drafts.length} 份稿子，${pieces.length} 小块 → ${out}`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  store.close();
  queue.close();
  rmSync(room, { recursive: true, force: true, maxRetries: 5 });
  process.exit();
}
