// 检查写好的稿子，两道。先用代码查硬规则，过了再请另一个模型挑错。
import { isBadAnswer, realError } from "../errors";
import { OWNER } from "../names";
import { REVIEW } from "../prompts";
import { checkPaper, type Paper, partsOf, type Problem } from "../rules";
import { askJson, type Run } from "../run";
import { findQuote } from "../text";
import { NOT_FOUND } from "../tools";
import type { Brief, Written } from "./draft";

const list = (items: string[]) => items.map(i => `- ${i}`).join("\n");

function describePaper({ title, body, sheet }: Paper): string {
  const table = sheet ? [`表格上方写明：${sheet.notice}`, `列：${sheet.columns.join("｜")}`, ...sheet.rows.map(r => `行：${r.join("｜")}`)] : [];
  return [`标题：${title}`, ...table, `正文：${body}`].join("\n");
}

/** 挑错的模型只看得到稿子、规则、允许用的事实，和写稿时另外查到的。它必须抄出原句，抄不出来的不算，免得它凭空挑刺 */
async function review(run: Run, { paper, found }: Written, brief: Brief): Promise<Problem[]> {
  const proofs = found.filter(text => !text.endsWith(NOT_FOUND));
  const user = [
    `销售本人：${OWNER}`,
    `收件人：${brief.recipient}`,
    `稿子是：${brief.job.kind}`,
    `这次要办的事：${brief.task}`,
    `# 必须守的规则\n${list(brief.rules)}`,
    `# 允许用的事实\n${list(brief.facts.map(f => `${f.subject}：${f.statement}`))}`,
    ...(proofs.length ? [`# 写稿时查到的，也算有依据\n${proofs.join("\n\n")}`] : []),
    ...(brief.job.table ? [`# 表格原来的列\n${brief.job.table.columns.join("、")}。没有内容的格子就该留空`] : []),
    `# 稿子\n${describePaper(paper)}`,
  ].join("\n\n");
  const { problems } = await askJson(run, REVIEW, user);
  return problems.flatMap((p): Problem[] => {
    const sentence = partsOf(paper).map(part => findQuote(part, p.sentence)).find(s => s !== null);
    return sentence ? [{ sentence, why: p.why.trim() || "这句可能有问题", leak: false }] : [];
  });
}

/** 开头叫的是另一个人。模型看着记录写，常把记录里的人当成收件人 */
function wrongName({ body }: Paper, { job, known }: Brief): Problem[] {
  const [first = "", call = ""] = /^\s*([^\s，,。：:！!]{2,6})[，,：:！!]/.exec(body) ?? [];
  const name = known.roster.knows(call) ? known.roster.nameOf(call) : job.to;
  return name === job.to ? [] : [{ sentence: first.trim(), why: `这份是写给${job.to}的，开头叫的却是${call}`, leak: false }];
}

/** alone：没有第二个模型看过，交的时候要说一声 */
export async function checkDraft(run: Run, written: Written, brief: Brief): Promise<{ problems: Problem[]; alone: boolean }> {
  const { paper } = written;
  const hard = [...checkPaper(paper, brief.list), ...wrongName(paper, brief)];
  if (hard.length) return { problems: hard, alone: false };
  try {
    return { problems: await review(run, written, brief), alone: false };
  } catch (e) {
    // 稿子已经写好，代码也查过了，不能因为挑错的没按要求回答就白写。连不上的不算，那要等连上了接着挑
    if (isBadAnswer(realError(e))) return { problems: [], alone: true };
    throw e;
  }
}
