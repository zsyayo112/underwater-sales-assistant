// 图片转文字准不准：npm run eval:images [-- --times=3]
// 拿 data/simulated/images 里的图用真模型转成文字，和同名 .txt 里的正确文字一行一行对。
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { imageToText } from "../src/agent/answer";
import { openGate } from "../src/agent/model";
import { newFile, noKey, resultsDir, Stop } from "./files";

const DIR = "data/simulated/images";
const VISITOR = { visitorId: "eval-images", pretendPrimaryDown: false };

/** 空格、全角半角的差别不算错 */
const plain = (text: string) => text.normalize("NFKC").replace(/\s/g, "");

/**
 * 正确文字里的每一行，转出来的文字里都要按顺序找得到。
 * "某某：某句话"分成两行写也算对，但名字要在这句话前面、上一句话后面，不然就是记错了人。
 */
export function compare(right: string, text: string): { total: number; missing: string[]; extra: string } {
  const got = plain(text);
  const lines = right.split("\n").map(line => line.trim()).filter(Boolean);
  const names = new Set<string>();
  const missing: string[] = [];
  let at = 0;
  let extra = "";
  for (const line of lines) {
    const whole = plain(line);
    const [, name = "", words = ""] = /^([^:]{2,6}):(.+)$/.exec(whole) ?? [];
    if (name) names.add(name);
    const start = [whole, words].filter(Boolean).map(part => ({ part, start: got.indexOf(part, at) })).find(found => found.start >= 0);
    const before = start && got.slice(at, start.start);
    if (!start || (start.part === words && !before!.includes(name))) {
      missing.push(line);
      continue;
    }
    extra += before;
    at = start.start + start.part.length;
  }
  extra += got.slice(at);
  // 每句前面重写的名字、时间，和空行里的逗号，不算多写
  for (const name of names) extra = extra.replaceAll(name, "");
  return { total: lines.length, missing, extra: extra.replace(/\d{1,2}:\d{2}|,/g, "") };
}

interface Result extends ReturnType<typeof compare> { name: string; ms: number; text: string }

async function check(name: string, gate: ReturnType<typeof openGate>): Promise<Result> {
  const image = { mime: "image/png", base64: readFileSync(join(DIR, `${name}.png`)).toString("base64") };
  const began = Date.now();
  const text = await imageToText(image, gate, VISITOR);
  return { name, ms: Date.now() - began, text, ...compare(readFileSync(join(DIR, `${name}.txt`), "utf8"), text) };
}

function report(results: Result[]): string {
  const rows = results.map(r => `| ${r.name} | ${r.total - r.missing.length} / ${r.total} | ${r.missing.join("；") || "没有"} | ${r.extra || "没有"} | ${(r.ms / 1000).toFixed(1)} 秒 |`);
  const texts = [...new Map(results.map(r => [r.name, r.text]))].flatMap(([name, text]) => [`## ${name}`, "", "```", text, "```", ""]);
  return ["# 图片转文字", "", "| 图片 | 对了几行 | 没对上的 | 多写的 | 用时 |", "|---|---|---|---|---|", ...rows, "", ...texts].join("\n");
}

async function main() {
  if (!process.env.DEEPSEEK_API_KEY) throw new Stop(noKey("这个测试只能用真模型"));
  const times = Number(process.argv.find(arg => arg.startsWith("--times="))?.split("=")[1] ?? 3);
  const names = readdirSync(DIR).filter(file => file.endsWith(".png")).map(file => file.slice(0, -4));
  const gate = openGate();
  const results = await Promise.all(names.flatMap(name => Array.from({ length: times }, () => check(name, gate))));
  const file = `${newFile(resultsDir(false), "images")}.md`;
  writeFileSync(file, report(results));
  console.log(`${report(results).split("\n## ")[0]}\n报告：${file}`);
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("eval/images.ts")) {
  await main().catch(error => {
    if (!(error instanceof Stop)) throw error;
    console.log(error.message);
    process.exitCode = 1;
  });
}
