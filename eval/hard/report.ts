// 四个测试共用的报告样子：最上面一两句话说过没过，然后是逐条对照，最后才是细节。

/** 要做到的一件事 */
export interface Check {
  rule: string;
  /** null 是这次没判，例如假模型不懂内容 */
  ok: boolean | null;
  /** 实际怎么样 */
  saw: string;
}

export interface HardReport {
  title: string;
  at: string;
  command: string;
  fake: boolean;
  checks: Check[];
  /** 清单下面的正文，写成 Markdown */
  body: string[];
  /** 问了几次模型、花了多少钱。只走 HTTP 的那个测试量不到，就没有 */
  cost?: string;
}

export const cell = (text: string) => text.replaceAll("|", "｜").replace(/\s*\n\s*/g, " ").trim() || "—";
export const short = (text: string, max = 80) => (cell(text).length > max ? `${cell(text).slice(0, max)}…` : cell(text));
export const table = (head: string[], rows: (string | number)[][]) =>
  [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map(row => `| ${row.map(x => cell(String(x))).join(" | ")} |`)];

export function conclusion({ checks, fake }: Pick<HardReport, "checks" | "fake">): string {
  const wrong = checks.filter(c => c.ok === false);
  const skipped = checks.filter(c => c.ok === null).length;
  const judged = checks.length - skipped;
  const result = wrong.length
    ? `**没过。** ${judged} 条里有 ${wrong.length} 条没做到：${wrong.map(c => `${c.rule}（${short(c.saw)}）`).join("；")}。`
    : `**过了。** 判了 ${judged} 条，都做到了。`;
  const left = skipped ? `另外 ${skipped} 条${fake ? "要看懂内容，假模型不懂，" : ""}没有判。` : "";
  return `${result}${left}${fake ? "这次配的是假模型，只说明流程走得通。" : ""}`;
}

const MARK = (ok: Check["ok"]) => (ok === null ? "没判" : ok ? "过" : "**没过**");

export function toMarkdown(report: HardReport): string {
  return [
    `# ${report.title}，${report.at.slice(0, 16).replace("T", " ")}`,
    "",
    conclusion(report),
    "",
    ...table(["", "要做到的", "实际"], report.checks.map(c => [MARK(c.ok), c.rule, c.saw])),
    "",
    ...report.body,
    "",
    "## 怎么跑的",
    "",
    `- 命令：\`${report.command}\``,
    ...(report.cost ? [`- ${report.cost}`] : []),
    "- 原始结果在同名的 .json 里",
    "",
  ].join("\n");
}
