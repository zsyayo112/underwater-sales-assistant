// 做到一半断掉，接不接得上。同一份资料库抄三份，各跑各的：一口气跑完；中途点停止再继续；中途强制结束，另起一个进程接着做。
// 只配假模型：真模型每次的回答不一样，没法逐字比。
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { openStore } from "../../src/store/db";
import { contentOf, fill, spent, VISITOR } from "./bulk";
import { short, table, type Check } from "./report";
import { secondsSince, tempFolder } from "./room";

/** 断在全部请求的几成：读材料时、合并时、起草时各一次 */
const CUT_AT = [0.4, 0.85, 0.96];
/** 一个访客同时最多 20 个请求，断电时在路上的不会比这多 */
const MOST_ON_THE_WAY = 20;
/** 一个进程最多跑多久，超了就是卡住了 */
const LONGEST = 180_000;

export type Way = "一口气跑完" | "点停止再继续" | "强制结束再接着做";

/** 断了一次 */
export interface Cut {
  /** 断在第几次请求，那时在做哪一步 */
  at: number;
  step: string;
  /** 断的那一刻，发出去了、结果还没存下来的有几个 */
  onTheWay: number;
  /** 停下来以后、接着做之前，又发了几次。应该是 0 */
  sentWhileStopped: number;
}

export interface WayResult {
  /** 一共问了模型几次，几个进程加起来 */
  asked: number;
  /** 每次问的内容，写成"步骤 指纹"。内容一样，指纹就一样 */
  prompts: string[];
  cuts: Cut[];
  seconds: number;
  /** 每个项目的结果，和所有人物卡片，都写成 JSON 文字，用来逐字比 */
  results: Record<string, string>;
}

export interface CutRaw {
  materials: number;
  ways: Record<Way, WayResult>;
}

// ---------- 记录：发一次请求记一行，断了、接上也各记一行。进程被杀了，写下的还在 ----------

export const noteAsked = (log: string, step: string, prompt: string) => appendFileSync(log, `发 ${step} ${createHash("sha1").update(prompt).digest("hex").slice(0, 12)}\n`);
export const noteCut = (log: string, onTheWay: number) => appendFileSync(log, `断 ${onTheWay}\n`);
export const noteGoOn = (log: string) => appendFileSync(log, "接\n");

export function readLog(text: string): Pick<WayResult, "asked" | "prompts" | "cuts"> {
  const cuts: Cut[] = [];
  const prompts: string[] = [];
  let stopped: Cut | null = null;
  for (const [what, about = "", print = ""] of text.split("\n").filter(Boolean).map(line => line.split(" "))) {
    if (what === "发") {
      prompts.push(`${about} ${print}`);
      if (stopped) stopped.sentWhileStopped++;
    }
    if (what === "断") cuts.push((stopped = { at: prompts.length, step: stepOf(prompts.at(-1)), onTheWay: Number(about), sentWhileStopped: 0 }));
    if (what === "接") stopped = null;
  }
  return { asked: prompts.length, prompts, cuts };
}
const stepOf = (prompt = "") => prompt.split(" ")[0]!;

/** 存下来的小块有几个。假模型不出错，每次请求正好存一块 */
export function savedPieces(file: string): number {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return Number(db.prepare("select count(*) as count from piece where result is not null").get()!.count);
  } finally {
    db.close();
  }
}

// ---------- 跑 ----------

interface Place {
  file: string;
  log: string;
  projects: string[];
}

/** 另开一个进程。做完返回 true；到了要断的地方会先来说一声，这时强制结束它，返回 false */
async function work({ file, log, projects }: Place, way: Way, cutAt: number[]): Promise<boolean> {
  const child = fork(fileURLToPath(new URL("cut-child.ts", import.meta.url)), [file, log, way, cutAt.join(), projects.join()], { execArgv: ["--no-warnings", "--import", "tsx"] });
  const tooLong = setTimeout(() => child.kill("SIGKILL"), LONGEST);
  let cut = false;
  child.once("message", () => {
    cut = true;
    child.kill("SIGKILL");
  });
  const [code] = await once(child, "exit");
  clearTimeout(tooLong);
  if (!cut && code !== 0) throw new Error(`“${way}”的进程没有正常做完`);
  return !cut;
}

async function runWay(place: Place, way: Way, cutAt: number[]): Promise<WayResult> {
  const start = performance.now();
  if (way !== "强制结束再接着做") await work(place, way, cutAt);
  else {
    let lost = 0;
    for (const at of [...cutAt, Infinity]) {
      const sent = () => readLog(readFileSync(place.log, "utf8")).asked;
      if (await work(place, way, [at - sent()])) break;
      const onTheWay = sent() - savedPieces(place.file) - lost; // 前几次断电丢掉的不能再算一遍
      lost += onTheWay;
      noteCut(place.log, onTheWay);
      noteGoOn(place.log);
    }
  }
  const store = openStore(place.file);
  const results = Object.fromEntries(place.projects.map(id => [id, contentOf(store.knowledge(VISITOR, id))]));
  // 谁先做完，谁的人物卡片就先存进去，所以先排好再比
  results["人物"] = JSON.stringify(store.people(VISITOR).map(p => ({ ...p, projectIds: p.projectIds.toSorted() })).toSorted((a, b) => a.id.localeCompare(b.id)));
  store.close();
  return { ...readLog(readFileSync(place.log, "utf8")), seconds: secondsSince(start), results };
}

export async function runCut(each: number, say: (line: string) => void): Promise<CutRaw> {
  const folder = tempFolder();
  try {
    const first = join(folder.path, "first.db");
    const store = openStore(first);
    const { projects, ids } = fill({ store }, each);
    store.close();
    // 材料的编号是随机的，结论的编号又是照它算的。抄同一份，三边才比得了
    const place = (name: string): Place => {
      const [file, log] = [join(folder.path, `${name}.db`), join(folder.path, `${name}.txt`)];
      copyFileSync(first, file);
      if (!existsSync(log)) writeFileSync(log, "");
      return { file, log, projects };
    };
    const told = (way: Way, result: WayResult) => {
      say(`${way}：${spent(result.seconds)}，问了模型 ${result.asked} 次${result.cuts.length ? `，断在第 ${result.cuts.map(c => `${c.at} 次（${c.step}）`).join("、第 ")}` : ""}`);
      return result;
    };
    const whole = told("一口气跑完", await runWay(place("whole"), "一口气跑完", []));
    const cutAt = CUT_AT.map(part => Math.round(whole.asked * part));
    const [stop, kill] = await Promise.all((["点停止再继续", "强制结束再接着做"] as const).map(async (way, i) => told(way, await runWay(place(`way${i}`), way, cutAt))));
    return { materials: Object.keys(ids).length, ways: { 一口气跑完: whole, 点停止再继续: stop!, 强制结束再接着做: kill! } };
  } finally {
    folder.remove();
  }
}

// ---------- 判 ----------

/** 第一处不一样的地方，写成"在哪：一边 → 另一边" */
export function firstDifference(a: unknown, b: unknown, where = ""): string | null {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (a && b && typeof a === "object" && typeof b === "object") {
    const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
    for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
      const found = firstDifference(x[key], y[key], where ? `${where}.${key}` : key);
      if (found) return found;
    }
  }
  return `${where}：${JSON.stringify(a) ?? "没有"} → ${JSON.stringify(b) ?? "没有"}`;
}

export function differences(whole: WayResult, other: WayResult): string[] {
  return Object.keys(whole.results).flatMap(id => {
    const found = firstDifference(JSON.parse(whole.results[id]!), JSON.parse(other.results[id] ?? "null"));
    return found ? [`${id} 的 ${found}`] : [];
  });
}

/** 一口气跑完时没问过的话。不是重复劳动，是断了以后问的内容变了 */
export const newlyAsked = (whole: WayResult, other: WayResult) => [...new Set(other.prompts)].filter(prompt => !whole.prompts.includes(prompt)).map(stepOf);

export function judgeCut({ ways }: CutRaw): Check[] {
  const whole = ways["一口气跑完"];
  return (["点停止再继续", "强制结束再接着做"] as const).flatMap((way): Check[] => {
    const { asked, cuts } = ways[way];
    const extra = asked - whole.asked;
    const onTheWay = cuts.reduce((sum, c) => sum + c.onTheWay, 0);
    const after = cuts.reduce((sum, c) => sum + c.sentWhileStopped, 0);
    const wrong = differences(whole, ways[way]);
    const most = Math.max(0, ...cuts.map(c => c.onTheWay));
    const fresh = newlyAsked(whole, ways[way]);
    return [
      { rule: `${way}：真的断了 ${CUT_AT.length} 次`, ok: cuts.length === CUT_AT.length, saw: cuts.map(c => `第 ${c.at} 次请求时，正在${c.step}`).join("；") || "一次都没断" },
      { rule: `${way}：结果和一口气跑完的一字不差`, ok: !wrong.length, saw: wrong.length ? `${wrong.length} 处不一样，第一处：${short(wrong[0]!, 200)}` : "一字不差" },
      { rule: `${way}：多问的次数不超过断的时候在路上的那几个`, ok: extra >= 0 && extra <= onTheWay && most <= MOST_ON_THE_WAY, saw: `一口气跑完问了 ${whole.asked} 次，这边 ${asked} 次，多 ${extra} 次；断的时候在路上的有 ${cuts.map(c => c.onTheWay).join("、") || 0} 个${fresh.length ? `；其中 ${fresh.length} 次问的内容和一口气跑完时不一样：${fresh.join("、")}` : ""}` },
      ...(way === "点停止再继续" ? [{ rule: `${way}：停下来以后不再发新的`, ok: after === 0, saw: after ? `又发了 ${after} 次` : "没有再发" }] : []),
    ];
  });
}

export function describeCut({ materials, ways }: CutRaw): string[] {
  return [
    `10 个项目，一共 ${materials} 份材料。断三次：一次在读材料时，一次在合并时，一次在起草时。`,
    "",
    ...table(["怎么跑", "用时", "问模型几次", "断在哪", "断的时候在路上几个"], Object.entries(ways).map(([way, r]) => [way, spent(r.seconds), r.asked, r.cuts.map(c => `第 ${c.at} 次（${c.step}）`).join("、") || "没断", r.cuts.map(c => c.onTheWay).join("、") || "—"])),
    "",
    "“在路上”是发出去了、结果还没存进资料库的。点停止时它们会做完并存好，所以接着跑不该多问；强制结束时它们丢了，要重问。",
    ...(["点停止再继续", "强制结束再接着做"] as const).flatMap(way => {
      const wrong = differences(ways["一口气跑完"], ways[way]);
      return wrong.length ? ["", `### ${way}：不一样的地方`, "", ...wrong.map(w => `- ${short(w, 400)}`)] : [];
    }),
  ];
}
