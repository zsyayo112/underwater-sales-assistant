// 跑几次、打分、写报告：
//   npm run eval -- --system=full,baseline --times=3 --scene=scene-b
//   --add=u1,n25          另外加几份模拟材料再跑：u1 到 u6 是新消息，n01 到 n30 是干扰
//   --now=2026-12-21T09:30:00+08:00   指定助手以为的"现在"
//   --backup-only         把主模型当成坏的，看只用备用模型时掉多少分
//   --fake                用假模型走一遍流程，不要 Key，分数不代表水平
//   --rescore=旧报告.json  改了打分规则以后，拿旧的原始结果重新打分，不重跑
//   --check-judge         不跑助手，只考一考判卷的模型准不准，两百来次很短的请求
//   --name=名字           报告文件的名字
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { ModelGate, PipelineHooks, PipelineInput, RunPipeline } from "../src/shared/contracts";
import type { RunLog } from "../src/shared/types";
import { runBaseline } from "./baseline";
import { checkJudge } from "./check-judge";
import { SYSTEM_NAME, toMarkdown, type Report, type RunRecord, type System } from "./report";
import { ONE_SHOT } from "./samples/one-shot";
import { loadScene, type Scene } from "./scene";
import { scoreResult, type Judge } from "./score";

/** 要告诉用户怎么办的错，只打印这句话，不打印一堆英文 */
class Stop extends Error {}

const NO_KEY = `还没填 DeepSeek 的 Key，跑不了真实模型。
怎么填：把 .env.example 复制成 .env.local，在 DEEPSEEK_API_KEY= 后面填上 Key，保存后再跑一次。
只想看看流程通不通，不用 Key：npm run eval -- --fake`;

const USAGE = "用法：npm run eval -- --system=full,baseline --times=3 --scene=scene-b [--add=u1,n25] [--now=2026-12-21T09:30:00+08:00] [--backup-only] [--fake] [--rescore=旧报告.json] [--check-judge] [--name=名字]";

function readOptions(argv: string[]) {
  // PowerShell 会把 --add=u1,n25 拆成两个参数，这里接回去
  const args = argv.reduce<string[]>((done, arg) => (arg.startsWith("--") || !done.length ? [...done, arg] : [...done.slice(0, -1), `${done.at(-1)},${arg}`]), []);
  const text = { type: "string" } as const;
  const flag = { type: "boolean", default: false } as const;
  const parse = () => parseArgs({ args, options: { system: text, times: text, scene: text, add: text, now: text, name: text, out: text, rescore: text, "backup-only": flag, "check-judge": flag, fake: flag } }).values;
  let given: ReturnType<typeof parse>;
  try {
    given = parse();
  } catch (e) {
    const which = (e as Error).message.match(/'(-[^' ]+)/)?.[1];
    throw new Stop(`${which ? `看不懂 ${which} 这个选项` : "选项写得不对"}。\n${USAGE}`);
  }
  const list = (value?: string) => (value ?? "").split(",").map(s => s.trim()).filter(Boolean);
  const systems = list(given.system ?? "full,baseline");
  const wrong = systems.find(s => !(s in SYSTEM_NAME));
  if (wrong) throw new Stop(`没有 ${wrong} 这个版本。--system 可以写 full（正式版）、baseline（最简版），或者两个都写`);
  const times = Number(given.times ?? 3);
  if (!Number.isInteger(times) || times < 1 || times > 20) throw new Stop("--times 要写 1 到 20 的整数");
  return { ...given, systems: systems as System[], times, scene: given.scene ?? "scene-b", add: list(given.add), backupOnly: given["backup-only"], argv: args };
}
type Options = ReturnType<typeof readOptions>;

const beijing = () => `${new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 19)}+08:00`;

function openScene(options: Pick<Options, "scene" | "add" | "now" | "backupOnly">): Scene {
  try {
    return loadScene(options.scene, options);
  } catch (e) {
    throw new Stop((e as Error).message);
  }
}

// ---------- 两个版本 ----------

/** 正式版。每次跑都用新的空仓库，免得第二次直接拿第一次存的结果 */
async function runFull(input: PipelineInput, gate: ModelGate, log: RunLog[]) {
  const { runPipeline } = (await import("../src/agent/graph")) as { runPipeline: RunPipeline };
  const saved = new Map<string, Promise<unknown>>();
  const hooks: PipelineHooks = {
    signal: new AbortController().signal,
    once: <T>(key: string, make: () => Promise<T>) => {
      if (!saved.has(key)) {
        const doing = make();
        saved.set(key, doing);
        doing.catch(() => saved.delete(key));
      }
      return saved.get(key) as Promise<T>;
    },
    progress: () => {},
    log: entry => void log.push(entry),
  };
  return runPipeline(input, hooks, gate);
}

async function runOnce(system: System, n: number, scene: Scene, gate: ModelGate): Promise<RunRecord> {
  const log: RunLog[] = [];
  // 每次用自己的访客编号，几次一起跑也不会互相占名额
  const visitorId = `eval-${system}-${n}`;
  const input = { ...scene.input, runId: `${visitorId}-${Date.now()}`, visitorId };
  const caller = { visitorId, pretendPrimaryDown: input.pretendPrimaryDown, log: (entry: RunLog) => void log.push(entry) };
  const start = performance.now();
  const [result, error] = await (system === "full" ? runFull(input, gate, log) : runBaseline(input, gate, caller)).then(
    r => [r, null] as const,
    (e: unknown) => [null, e instanceof Error ? e.message : String(e)] as const,
  );
  const calls = log.filter(l => l.model);
  const token = (kind: "input" | "cached" | "output") => calls.reduce((sum, l) => sum + (l.tokens?.[kind] ?? 0), 0);
  return {
    system, n, error, result, score: null,
    seconds: Math.round((performance.now() - start) / 100) / 10,
    requests: calls.length,
    backup: calls.filter(l => l.usedFallback).length,
    tokens: { input: token("input"), cached: token("cached"), output: token("output") },
  };
}

// ---------- 接上模型 ----------

interface Gates {
  of(system: System): ModelGate;
  /** 判卷用。假模型不会判卷，就不给 */
  judge?: Judge;
}

async function openGates(fake: boolean): Promise<Gates> {
  if (fake) {
    const baseline: ModelGate = { json: async req => req.schema.parse(ONE_SHOT), chat: () => { throw new Error("最简版用不到"); } };
    const full = existsSync("src/agent/fake.ts") ? (await import("../src/agent/fake")).fakeGate() : baseline;
    return { of: system => (system === "full" ? full : baseline) };
  }
  if (!process.env.DEEPSEEK_API_KEY) throw new Stop(NO_KEY);
  const gate = (await import("../src/agent/model")).openGate();
  // 判卷不受"只用备用模型"影响，不然分数变了，分不清是谁的原因
  return { of: () => gate, judge: { gate, caller: { visitorId: "eval-judge", pretendPrimaryDown: false } } };
}

// ---------- 报告 ----------

/** 每次运行都留着，不覆盖以前的 */
function newFile(dir: string, name: string): string {
  mkdirSync(dir, { recursive: true });
  const time = beijing().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
  for (let i = 1; ; i++) {
    const path = join(dir, `${time}-${name}${i > 1 ? `-${i}` : ""}`);
    if (!existsSync(`${path}.json`) && !existsSync(`${path}.md`)) return path;
  }
}

function save(path: string, report: Report, scene: Scene) {
  writeFileSync(`${path}.json`, `${JSON.stringify(report, null, 1)}\n`);
  writeFileSync(`${path}.md`, toMarkdown(report, scene.items));
}

function printed(r: RunRecord): string {
  const name = `${SYSTEM_NAME[r.system]}第 ${r.n} 次`;
  if (r.error) return `${name}：没跑成。${r.error}`;
  const hard = r.score!.hard.filter(h => h.sure).length;
  return `${name}：${r.score!.max ? `${r.score!.total}/${r.score!.max} 分` : "没有标准答案，不打分"}${hard ? `，有 ${hard} 处泄露或乱答应` : ""}，用时 ${r.seconds} 秒`;
}

async function score(record: RunRecord, scene: Scene, judge?: Judge) {
  if (!record.result) return;
  try {
    record.score = await scoreResult(record.result, scene, judge);
    record.error = null;
  } catch (e) {
    record.error = `跑成了，但打分时出错：${(e as Error).message}`;
  }
}

async function measure(options: Options): Promise<string> {
  const scene = openScene(options);
  const gates = await openGates(options.fake);
  const systems = options.systems.filter(s => s !== "full" || existsSync("src/agent/graph.ts"));
  if (systems.length < options.systems.length) console.log("正式版还没写好（没有 src/agent/graph.ts），这次只跑最简版。");
  if (!systems.length) throw new Stop("没有可以跑的版本。");

  const report: Report = {
    name: options.name ?? [...systems, ...options.add, options.backupOnly && "backup", options.fake && "fake"].filter(Boolean).join("-"),
    at: beijing(), scene: scene.name, now: scene.input.now, add: options.add, fake: options.fake, backupOnly: options.backupOnly, judged: !!gates.judge,
    command: ["npm run eval --", ...options.argv].join(" "),
    runs: [],
  };
  // 假模型的分数没有意义，放进不提交的目录，免得和真的混在一起
  const path = newFile(options.out ?? (options.fake ? ".data/eval" : "eval/results"), report.name);
  const jobs = systems.flatMap(system => Array.from({ length: options.times }, (_, i) => ({ system, n: i + 1 })));
  console.log(`${scene.name}，"现在"是 ${scene.input.now}${options.add.length ? `，加了 ${options.add.join("、")}` : ""}。一共跑 ${jobs.length} 次……`);

  await Promise.all(jobs.map(async ({ system, n }) => {
    const record = await runOnce(system, n, scene, gates.of(system));
    report.runs.push(record);
    report.runs.sort((a, b) => systems.indexOf(a.system) - systems.indexOf(b.system) || a.n - b.n);
    // 打分之前先存一次：打分出错、中途断了，花过钱的结果还在，修好以后用 --rescore 重新打分
    save(path, report, scene);
    await score(record, scene, gates.judge);
    save(path, report, scene);
    console.log(printed(record));
  }));
  return path;
}

async function rescore(options: Options): Promise<string> {
  if (!existsSync(options.rescore!)) throw new Stop(`找不到 ${options.rescore}`);
  const old = JSON.parse(readFileSync(options.rescore!, "utf8")) as Report;
  const scene = openScene(old);
  // 原来有模型复核，这次也要有，不然前后没法比
  const gates = old.judged ? await openGates(false) : undefined;
  const { runs } = old;
  await Promise.all(runs.map(r => score(r, scene, gates?.judge)));
  const report: Report = { ...old, name: options.name ?? `${old.name}-rescore`, at: beijing(), command: ["npm run eval --", ...options.argv].join(" "), runs };
  const path = newFile(options.out ?? (old.fake ? ".data/eval" : "eval/results"), report.name);
  save(path, report, scene);
  runs.forEach(r => console.log(printed(r)));
  return path;
}

async function examine(options: Options): Promise<string> {
  const { judge } = await openGates(options.fake);
  if (!judge) throw new Stop("假模型不会判卷，考它没有意义。填好 Key 以后，去掉 --fake 再跑。");
  // 样本都是照场景 B 原来的材料写的，所以不管别的选项
  const text = await checkJudge(openScene({ scene: "scene-b", add: [], backupOnly: false }), judge);
  const path = newFile(options.out ?? "eval/results", options.name ?? "judge");
  writeFileSync(`${path}.md`, text);
  console.log(text);
  return path;
}

try {
  const options = readOptions(process.argv.slice(2));
  const path = await (options["check-judge"] ? examine(options) : options.rescore ? rescore(options) : measure(options));
  console.log(`报告：${path}.md${existsSync(`${path}.json`) ? "（原始结果在同名的 .json）" : ""}`);
} catch (e) {
  if (!(e instanceof Stop)) throw e;
  console.log(e.message);
  process.exitCode = 1;
}
