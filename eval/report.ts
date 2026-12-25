// 把几次打分排成一份能贴进文档的报告。最要紧的放最上面：泄露、没跑成的，然后才是分数。
import type { PipelineResult } from "../src/shared/contracts";
import type { AnswerItem } from "./scene";
import type { ItemScore, Score } from "./score";

export type System = "full" | "baseline";
export const SYSTEM_NAME: Record<System, string> = { full: "正式版", baseline: "最简版" };

export interface RunRecord {
  system: System;
  /** 第几次 */
  n: number;
  seconds: number;
  /** 发了几次请求，其中几次换了备用模型 */
  requests: number;
  backup: number;
  tokens: { input: number; cached: number; output: number };
  /** 没跑成的原因。没跑成按 0 分算 */
  error: string | null;
  score: Score | null;
  /** 原始结果，改了打分规则以后可以拿它重新打分 */
  result: PipelineResult | null;
}

export interface Report {
  name: string;
  at: string;
  scene: string;
  now: string;
  add: string[];
  fake: boolean;
  backupOnly: boolean;
  /** 有没有让模型再读一遍 */
  judged: boolean;
  command: string;
  runs: RunRecord[];
}

const cell = (text: string) => text.replaceAll("|", "｜").replace(/\s*\n\s*/g, " ").trim() || "—";
const short = (text: string, max = 80) => (cell(text).length > max ? `${cell(text).slice(0, max)}…` : cell(text));
const table = (head: string[], rows: string[][]) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map(r => `| ${r.join(" | ")} |`)];
const round = (n: number) => String(Math.round(n * 10) / 10);
const average = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;

const totalOf = (r: RunRecord) => r.score?.total ?? 0;
const where = (r: RunRecord) => `${SYSTEM_NAME[r.system]}第 ${r.n} 次`;
const systemsIn = (runs: RunRecord[]) => [...new Set(runs.map(r => r.system))];

/** 分数有高有低，只比平均会看走眼，所以也看两边有没有重叠 */
function conclusion({ runs, fake }: Report): string {
  const max = Math.max(0, ...runs.map(r => r.score?.max ?? 0));
  const all = systemsIn(runs).map(system => {
    const totals = runs.filter(r => r.system === system).map(totalOf);
    return { name: SYSTEM_NAME[system], mean: average(totals), worst: Math.min(...totals), best: Math.max(...totals), times: totals.length };
  });
  const each = all.map(s => `${s.name}平均 ${round(s.mean)} / ${max}，最差 ${s.worst}`).join("；");
  // 假模型的高低没有意义，不下结论
  if (all.length < 2 || fake) return `${each}。`;
  const [high, low] = [...all].sort((a, b) => b.mean - a.mean) as [(typeof all)[0], (typeof all)[0]];
  if (high.mean === low.mean) return `${each}。两边平均一样。`;
  const gap = `${high.name}平均高 ${round(high.mean - low.mean)} 分`;
  const sure = high.worst > low.best ? `最差的一次（${high.worst}）也比${low.name}最好的一次（${low.best}）高` : `但有重叠：${high.name}最差 ${high.worst}，${low.name}最好 ${low.best}，不能只凭这几次下结论`;
  const simpler = high.name === SYSTEM_NAME.baseline ? "分步做没有带来好处，要先查清原因。" : "";
  return `${each}。${gap}，${sure}。${simpler}`;
}

function hardFaults(runs: RunRecord[]): string[] {
  const rows = runs.flatMap(r => (r.score?.hard ?? []).map(h => [where(r), h.id, cell(h.kind), short(h.sentence, 120), h.sure ? "确定" : "拿不准，请人看"]));
  return rows.length ? table(["哪次", "哪条", "出现了什么", "原句", "把握"], rows) : ["没有。"];
}

function totals(runs: RunRecord[]): string[] {
  const times = Math.max(...runs.map(r => r.n));
  const rows = systemsIn(runs).map(system => {
    const mine = runs.filter(r => r.system === system);
    const sum = (read: (r: RunRecord) => number) => mine.reduce((n, r) => n + read(r), 0);
    const totals = mine.map(totalOf);
    const token = (read: (r: RunRecord) => number) => Math.round(sum(read) / mine.length).toLocaleString("en-US");
    return [
      SYSTEM_NAME[system],
      ...Array.from({ length: times }, (_, i) => { const r = mine.find(x => x.n === i + 1); return !r ? "—" : r.error ? "没跑成" : String(totalOf(r)); }),
      round(average(totals)), String(Math.min(...totals)),
      String(sum(r => r.score?.hard.filter(h => h.sure).length ?? 0)),
      String(sum(r => r.score?.broken.length ?? 0)),
      `${round(average(mine.map(r => r.seconds)))} 秒`,
      `${round(average(mine.map(r => r.requests)))}${sum(r => r.backup) ? `（走备用的 ${round(average(mine.map(r => r.backup)))}）` : ""}`,
      `${token(r => r.tokens.input)}（缓存 ${token(r => r.tokens.cached)}）/ ${token(r => r.tokens.output)}`,
    ];
  });
  const head = ["版本", ...Array.from({ length: times }, (_, i) => `第 ${i + 1} 次`), "平均", "最差", "泄露或乱答应", "没守住的规矩", "平均用时", "平均请求数", "平均读 / 写的 token"];
  return table(head, rows);
}

/** 同一条规矩只写一行：几处，举一个例子 */
function brokenRules(runs: RunRecord[]): string[] {
  const rows = scored(runs).flatMap(r => {
    const ruleOf = (b: string) => b.split("：")[0]!;
    return [...new Set(r.score!.broken.map(ruleOf))].map(rule => {
      const same = r.score!.broken.filter(b => ruleOf(b) === rule);
      return [where(r), cell(rule), String(same.length), short(same[0]!.slice(rule.length + 1))];
    });
  });
  return rows.length ? table(["哪次", "什么没守住", "几处", "例子"], rows) : ["都守住了。"];
}

const NEEDS_EYES = new Set<ItemScore["by"]>(["说法不一", "没判出来", "模型"]);
const scored = (runs: RunRecord[]) => runs.filter(r => r.score);
const itemIn = (r: RunRecord, id: string) => r.score!.items.find(i => i.id === id);

function eachItem(runs: RunRecord[], items: AnswerItem[]): string[] {
  const systems = systemsIn(runs);
  const rows = items.filter(item => scored(runs).some(r => itemIn(r, item.id))).map(item => [
    item.id, cell(item.title), String(item.weight),
    ...systems.map(system => {
      const mine = scored(runs).filter(r => r.system === system).map(r => itemIn(r, item.id)!);
      if (!mine.length) return "—";
      return `${mine.filter(i => i.got).length}/${mine.length}${mine.some(i => NEEDS_EYES.has(i.by)) ? " ＊" : ""}`;
    }),
  ]);
  return table(["编号", "说的是什么", "分值", ...systems.map(s => `${SYSTEM_NAME[s]}过了几次`)], rows);
}

/** 同一条、同一个原因只写一行，后面标是哪几次 */
function lostItems(runs: RunRecord[]): string[] {
  const lost = new Map<string, { row: string[]; times: number[] }>();
  for (const r of scored(runs)) for (const i of r.score!.items.filter(i => !i.got)) {
    const row = [SYSTEM_NAME[r.system], `${i.id} ${cell(i.title)}`, `-${i.weight}`, short(i.why, 160), short(i.quote)];
    const same = lost.get(row.join()) ?? { row, times: [] };
    same.times.push(r.n);
    lost.set(row.join(), same);
  }
  const rows = [...lost.values()].map(({ row: [system, ...rest], times }) => [system!, times.join("、"), ...rest]);
  return rows.length ? table(["版本", "第几次", "哪条", "扣分", "为什么", "依据的那句"], rows) : ["没有扣分。"];
}

function needEyes(runs: RunRecord[]): string[] {
  const rows = scored(runs).flatMap(r => r.score!.items.filter(i => NEEDS_EYES.has(i.by)).map(i => [where(r), `${i.id} ${cell(i.title)}`, i.by === "模型" ? "只有模型判" : i.by, `${i.got}/${i.weight}`, short(i.why, 200), short(i.quote)]));
  return rows.length ? table(["哪次", "哪条", "怎么判的", "现在给了", "说法", "依据的那句"], rows) : ["没有。"];
}

function addedMaterials(runs: RunRecord[], items: AnswerItem[]): string[] {
  const first = scored(runs)[0]?.score;
  if (!first?.added.length) return [];
  const out = ["", "## 加进来的材料", "", ...table(["编号", "为什么加它"], first.added.map(a => [a.id, cell(a.why)]))];

  const skipped = first.skipped.map(s => `${s.id} ${s.title}（因为 ${s.because.join("、")}）`);
  if (skipped.length) out.push("", `有了新消息，下面这几条的标准答案变了，**没有打分，也没算进满分**：${skipped.join("、")}。请对着看结果跟上没有：`, "");
  const compare = first.added.flatMap((a, i) => a.compare.flatMap((c, j) => scored(runs).map(r => {
    const said = r.score!.added[i]!.compare[j]!.said;
    return [a.id, cell(c.should), where(r), said.map(s => short(s, 120)).join("<br>") || "没找到相近的话"];
  })));
  if (compare.length) out.push(...table(["加了", "现在应该是", "哪次", "结果里最接近的几句"], compare));

  const astray = scored(runs).flatMap(r => r.score!.added.flatMap(a => [
    ...(a.wrongProject ? [[where(r), a.id, `分错项目：${a.wrongProject}`]] : []),
    ...a.appeared.map(x => [where(r), a.id, `出现了“${x.word}”：${short(x.sentence, 120)}`]),
  ]));
  out.push("", "### 有没有被带偏", "", ...(astray.length ? table(["哪次", "哪份", "怎么了"], astray) : ["没有。"]));

  const traps = first.added.filter(a => a.trap.length);
  if (traps.length) out.push("", ...table(["哪份干扰", "想带偏哪条", ...scored(runs).map(where)], traps.flatMap(a => a.trap.map(id => [
    a.id, `${id} ${items.find(i => i.id === id)?.title ?? ""}`, ...scored(runs).map(r => { const i = itemIn(r, id); return !i ? "没打分" : i.got ? "对" : "**错**"; }),
  ]))));
  return out;
}

export function toMarkdown(report: Report, items: AnswerItem[]): string {
  const { runs } = report;
  const failed = runs.filter(r => r.error);
  const partly = runs.flatMap(r => (r.result?.failed ?? []).map(f => `${where(r)}：${f.materialId} 没读成，${cell(f.reason)}`));
  const notes = [
    report.fake && "**这是假模型跑的，只能说明流程走得通，分数不代表水平。**",
    report.backupOnly && "**主模型当成坏的，全部走备用模型。**",
    !report.judged && items.length > 0 && "这次没有让模型复核，要读句子的条目只按代码规则判。没见过的错误说法，代码会漏掉两到三成。",
  ].filter(n => n !== false);
  return [
    `# 打分：${report.scene}，${report.at.slice(0, 16).replace("T", " ")}`,
    "",
    ...notes.flatMap(n => [`> ${n}`, ""]),
    items.length ? conclusion(report) : "这个场景还没写标准答案，只跑不打分。",
    "",
    "## 先看这里：写给别人的内容里，出现了不该有的话",
    "",
    ...hardFaults(runs),
    ...(failed.length ? ["", "## 没跑成的（按 0 分算）", "", ...failed.map(r => `- ${where(r)}：${cell(r.error!)}`)] : []),
    ...(partly.length ? ["", "## 有材料没读成", "", ...partly.map(p => `- ${p}`)] : []),
    "",
    "## 总分",
    "",
    ...totals(runs),
    "",
    "## 没守住的规矩",
    "",
    "内容对不对都要守的，不计分：原话一字不差、同一件事最多一条有效、在等要写等谁、稿子只用收件人能看的……",
    "",
    ...brokenRules(runs),
    "",
    "## 每条得失",
    "",
    ...eachItem(runs, items),
    "",
    "带 ＊ 的有模型参与判，或者两边说法不一，见“请人看一眼”。",
    "",
    "## 扣分的原因",
    "",
    ...lostItems(runs),
    "",
    "## 请人看一眼",
    "",
    ...needEyes(runs),
    ...addedMaterials(runs, items),
    "",
    "## 怎么跑的",
    "",
    `- 命令：\`${report.command}\``,
    `- 助手以为的“现在”：${report.now}`,
    `- 判卷：金额、日期、收件人、状态由代码判；${report.judged ? "要读句子的，代码判完再让模型读一遍，两边都说对才给分" : "要读句子的也只由代码判"}`,
    `- 原始结果在同名的 .json 里。改了打分规则后，用 \`npm run eval -- --rescore=这个文件\` 重新打分，不用重跑`,
    "",
  ].join("\n");
}
