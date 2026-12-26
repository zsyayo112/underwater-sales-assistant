// 跑一遍流程，打印人能看懂的结果，再跑第二遍看看是不是一个请求都不发。
//   npx tsx src/agent/try.ts --scene=scene-b --fake
//   npx tsx --env-file=.env.local src/agent/try.ts --scene=scene-b          用真模型，要有 Key
//   加 --down 假装主模型出错；加 --out=文件.json 把结果存下来
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { ModelGate, PipelineHooks, PipelineInput, PipelineResult } from "../shared/contracts";
import type { Fact, Material, Person, Project, RunLog } from "../shared/types";
import { showTime } from "./dates";
import { fakeGate, type FakeOptions } from "./fake";
import { runPipeline } from "./graph";
import { openGate } from "./model";

const root = new URL("../../", import.meta.url);

interface Scene {
  project: Project;
  now: string;
  materials: (Pick<Material, "id" | "kind" | "title" | "time" | "by"> & { file: string })[];
}

export function loadScene(name: string): PipelineInput {
  const read = (file: string) => readFileSync(new URL(file, root), "utf8");
  const scene = JSON.parse(read(`data/${name}/scene.json`)) as Scene;
  return {
    runId: "try", visitorId: "try", projectId: scene.project.id, now: scene.now, projects: [scene.project],
    materials: scene.materials.map(({ file, ...m }) => ({ ...m, projectId: scene.project.id, text: read(`data/${name}/${file}`), origin: "given", removed: false, version: 1, addedAt: scene.now })),
    product: read("data/product.txt"), previous: { facts: [], todos: [], drafts: [] }, people: [], habits: [], pretendPrimaryDown: false,
  };
}

/** 把每一小块的结果记在内存里，正式运行时这件事由资料库来做 */
export function memoryHooks(log: RunLog[] = [], saved = new Map<string, Promise<unknown>>()): PipelineHooks {
  return {
    signal: new AbortController().signal,
    once: <T>(key: string, make: () => Promise<T>) => {
      if (!saved.has(key)) saved.set(key, make().catch(e => { saved.delete(key); throw e; }));
      return saved.get(key) as Promise<T>;
    },
    progress: () => {},
    log: entry => void log.push(entry),
  };
}

function print(result: PipelineResult) {
  const line = (f: Fact) => `  ${f.status === "有效" ? "✓" : f.status === "已过时" ? "✗" : "?"} [${f.topic}] ${f.subject}：${f.statement}（${f.who ?? "听不出是谁"}，${showTime(f.time)}；能告诉：${f.audience.join("、") || "只有你"}）${f.reason ? `\n      ${f.reason}` : ""}`;
  console.log(`\n${result.headline}\n`);
  console.log(`要做的事\n${result.todos.map(t => `  [${t.state}] ${t.title}${t.due ? `　${showTime(t.due)}` : t.dueText ? `　${t.dueText}` : ""}${t.waitingFor ? `　等${t.waitingFor}` : ""}\n      ${t.why}`).join("\n")}`);
  for (const d of result.drafts) {
    console.log(`\n写给${d.to}${d.via ? `（由${d.via}转交）` : ""}的${d.kind}：${d.title}　【${d.status}】`);
    if (d.sheet) console.log([d.sheet.notice, d.sheet.columns.join("｜"), ...d.sheet.rows.map(r => r.join("｜"))].map(t => `  ${t}`).join("\n"));
    console.log(d.body.split("\n").map(t => `  ${t}`).join("\n"));
    console.log(`  没写进去的：${d.leftOut.map(x => `${x.what}（${x.why}）`).join("；") || "没有"}`);
    if (d.problems.length) console.log(`  要你看：${d.problems.join("；")}`);
  }
  console.log(`\n项目情况\n${result.facts.map(line).join("\n")}`);
  const about = (p: Person) => [...p.aliases, p.org, p.role].filter(Boolean).join("，") || "只知道这个叫法";
  console.log(`\n人\n${result.people.map(p => `  ${p.name}（${about(p)}）${p.sure ? "" : " 拿不准是不是同一个人"}`).join("\n")}`);
  if (result.failed.length) console.log(`\n没读成的\n${result.failed.map(f => `  ${f.materialId}：${f.reason}`).join("\n")}`);
}

/** 有预先写好的回答就用它，看起来像真的；没有就用很粗的默认回答 */
async function openFake(scene: string): Promise<ModelGate> {
  const file = new URL(`./testing/${scene}.ts`, import.meta.url);
  const replies = existsSync(file) ? ((await import(file.href)) as { replies: FakeOptions["replies"] }).replies : undefined;
  return fakeGate({ latency: 5, replies });
}

async function main(args: string[]) {
  const option = (name: string) => args.find(a => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
  const scene = option("scene") ?? "scene-b";
  const input = { ...loadScene(scene), pretendPrimaryDown: args.includes("--down") };
  const gate = args.includes("--fake") ? await openFake(scene) : openGate();
  const log: RunLog[] = [];
  const hooks = memoryHooks(log);
  const run = async (from: PipelineInput) => {
    const [before, started] = [log.length, Date.now()];
    const result = await runPipeline(from, hooks, gate);
    const calls = log.slice(before).filter(l => l.model);
    const sum = (key: "input" | "cached" | "output") => calls.reduce((n, c) => n + (c.tokens?.[key] ?? 0), 0);
    return { result, summary: `${((Date.now() - started) / 1000).toFixed(1)} 秒，${calls.length} 次请求，其中换备用模型 ${calls.filter(c => c.usedFallback).length} 次；读了 ${sum("input")} 字（${sum("cached")} 字按缓存价），写了 ${sum("output")} 字` };
  };

  const first = await run(input);
  print(first.result);
  const { facts, todos, drafts, people } = first.result;
  const second = await run({ ...input, runId: "try-2", previous: { facts, todos, drafts }, people });
  console.log(`\n第一遍：${first.summary}\n再跑一遍：${second.summary}；变化 ${second.result.changes.length} 条`);
  const notes = log.filter(l => !l.model || !/好了/.test(l.text));
  if (notes.length) console.log(`\n值得看一眼的\n${notes.map(l => `  ${l.step ?? ""} ${l.text}`).join("\n")}`);
  const out = option("out");
  if (out) writeFileSync(out, `${JSON.stringify(first.result, null, 2)}\n`);
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("src/agent/try.ts")) {
  main(process.argv.slice(2)).catch(e => {
    console.error(`没跑成：${(e as Error).message}`);
    process.exitCode = 1;
  });
}
