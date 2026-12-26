// 回答提问、压缩对话、图片转文字。
import type { Answer, AnswerInput, ImageToText, Summarize } from "../shared/contracts";
import type { Fact, Quote, Todo } from "../shared/types";
import { datesIn, showTime } from "./dates";
import { isDown, realError } from "./errors";
import { amounts } from "../shared/money";
import { OWNER } from "./names";
import { ANSWER, SUMMARIZE, TRANSCRIBE } from "./prompts";
import { labelsOf, type Reply, review } from "./review";
import { askJson, askWithTools, type Desk, foundSoFar, retell } from "./run";
import { checkSuggest } from "./suggest";
import { clauses } from "./text";
import { openToolbox, type Toolbox } from "./tools";

const MOST_QUOTES = 6;
/** 一眼看得完的一句，最多这么多字 */
const GLANCE = 60;

// ---------- 回答 ----------

export const answer: Answer = async (input, gate, caller) => {
  // 每次提问都要重新查，不用存过的
  const desk: Desk = { gate, caller, once: (_key, make) => make() };
  const records = allIfFew(input);
  const box = openToolbox(input.lookup, input.now, records, undefined, { audience: true, looked: (words, found) => input.tell?.({ looked: { words, found } }) });
  const todos = (input.todos ?? []).filter(t => !t.removed);
  if (input.todos) box.give(`# 页面上的待办\n${todos.map(showTodo).join("\n") || "一件都没有"}`);
  if (records.length) box.give(`# 这个项目的全部记录\n${records.map(box.show).join("\n")}`);
  const question = [
    `现在：${showTime(input.now)}`,
    `提问的人：${OWNER}`,
    ...(input.summary ? [`更早聊过的，只用来了解前后文：${input.summary}`] : []),
    ...box.found.map(text => `\n${text}\n`),
    `问题：${input.question}`,
  ].join("\n");
  const history = input.recent.map(t => ({ fromOwner: t.role === OWNER, text: t.text }));

  const first = await askWithTools(desk, ANSWER, question, box, history);
  if (!first) return { text: "查了好几遍，还没找到准确的说法。你可以换个问法，或者直接看材料。", quotes: [], suggestMaterial: null };
  let reply = first;
  let suggest = checkSuggest(first.suggest, input);
  let seen = review(reply, input, box, suggest, todos.length);
  if (seen.problems.length) {
    input.tell?.({ fixing: true });
    const again = `${retell(history)}${question}${foundSoFar(box) || (box.given ? "" : "\n\n什么都没查到。")}\n\n# 你刚才的回答\n${JSON.stringify(reply)}\n\n# 问题，请改好\n${seen.problems.map(p => `- ${p}`).join("\n")}`;
    // 没改成也不要紧，用原来那份，review 会把不能说的拦下来
    reply = await askJson(desk, ANSWER, again).catch(e => { if (isDown(realError(e))) return first; throw e; });
    // 重写时它只顾着改毛病，常常把提议漏了
    suggest = checkSuggest(reply.suggest, input) ?? suggest;
    seen = review(reply, input, box, suggest, todos.length);
  }
  return { text: seen.text, quotes: evidence(reply, box, records, todos), suggestMaterial: suggest };
};

/** 这么多字约 4,000 个 token。一个项目的记录一般只有它的三分之一 */
const FEW = 6_500;

/** 记录不多就全部直接给，省得先查一轮，多等一倍的时间。多了还是让它自己查 */
function allIfFew({ lookup }: AnswerInput): Fact[] {
  const all = lookup.facts("");
  // 25 是每行都有的编号、标点和时间
  return all.reduce((sum, f) => sum + 25 + [f.subject, f.statement, f.reason ?? "", f.who ?? "", ...f.audience].join("、").length, 0) <= FEW ? all : [];
}

function showTodo(todo: Todo, i: number): string {
  const when = todo.due ? `${showTime(todo.due)} 前` : todo.dueText;
  const more = [todo.to && `给${todo.to}`, when, todo.waitingFor && `在等${todo.waitingFor}`].filter(Boolean).join("，");
  return `D${i + 1}. 【${todo.state}】${todo.title}${more ? `（${more}）` : ""}`;
}

/** 出处。先放它点名的原话，再放用到的记录的原话，最后是用到的待办依据的那几条 */
function evidence(reply: Reply, box: Toolbox, records: Fact[], todos: Todo[]): Quote[] {
  const labels = labelsOf(reply);
  const behind = labels.flatMap(l => todos[Number(/^D(\d+)$/.exec(l)?.[1]) - 1]?.factIds ?? []);
  const quotes = [...box.quotesOf(labels), ...records.filter(f => behind.includes(f.id)).flatMap(f => f.quotes)].map(({ materialId, text }) => ({ materialId, text }));
  return quotes.filter((quote, at) => !quotes.some((other, i) => i !== at && saidBy(other, quote, i < at))).slice(0, MOST_QUOTES);
}

/** 另一句已经说了这一句的意思，不用再放一遍。长的包着短的：长的一眼看得完就留长的，看不完就留短的 */
function saidBy(other: Quote, quote: Quote, earlier: boolean): boolean {
  if (other.materialId !== quote.materialId) return false;
  if (other.text === quote.text) return earlier;
  if (quote.text.includes(other.text)) return quote.text.length > GLANCE;
  return other.text.includes(quote.text) && other.text.length <= GLANCE;
}

// ---------- 压缩对话 ----------

const N = "(?:\\d{1,2}|[一二三四五六七八九十]{1,3})";
const HALF_DAY = "(?:上午|中午|下午|早上|晚上|凌晨|傍晚)";
const AROUND = "(?:之?前|以前|之?后|以后|左右)";
/** 只认得出是日期、钟点的才算。"7 号的目录""三点要求""有一点糊"里的都不是，换掉就成了错字 */
const WHEN = new RegExp([
  "(?:本|这|下|上)?个?(?:周|星期|礼拜)[一二三四五六日天]", "(?:今|明|后|昨|前)天", "\\d{1,2}\\s*[:：]\\s*\\d{2}",
  `${N}\\s*月(?:\\s*${N}\\s*(?:号|日))?`, `${N}\\s*日(?![志常程子])`,
  `(?<=[在到于约等]\\s*)${N}\\s*号(?=\\s*(?:$|[\\p{P}去来交开]|${AROUND}|${HALF_DAY}))`, `(?<![把拍做查照按填画第给]\\s*)${N}\\s*号(?=\\s*(?:${AROUND}|${HALF_DAY}|那天|当天|去|来|到|开会))`,
  `${HALF_DAY}\\s*${N}\\s*点半?`, `${N}\\s*点(?:半|钟|整)`, `(?<=[在到于约]\\s*)${N}\\s*点(?=$|\\p{P})`, `(?<![一差第]|有${N})${N}\\s*点(?=\\s*(?:${AROUND}|开会|出发|集合|见面|\\d))`,
].join("|"), "gu");
/** "1-2 座桥"是一到两座，不是 1 月 2 日 */
const isRange = (raw: string, after: string) => /^\d{1,2}\s*-\s*\d{1,2}$/.test(raw) && /^\s*[座个台份张页段条次人天周套]/.test(after);

/** 金额和日期会变，留在摘要里以后会被当真，所以由代码再去掉一遍 */
function withoutNumbers(text: string): string {
  let plain = text;
  for (const { raw, full } of datesIn(text, "2026-01-01")) if (full && !isRange(raw, text.slice(text.indexOf(raw) + raw.length))) plain = plain.replaceAll(raw, "某天");
  plain = plain.replace(WHEN, "某天");
  for (const { raw } of amounts(plain)) plain = plain.replace(new RegExp([...raw].map(c => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*"), "gi"), "某个数");
  // 写法太特别、没换干净的，整个半句不要
  return clauses(plain).filter(c => !amounts(c).length).join("").replace(/(某天[\s，,]*)+某天/g, "某天").trim();
}

export const summarize: Summarize = async (older, before, gate, caller) => {
  const talk = older.map(t => `${t.role}：${t.text}`).join("\n");
  const user = `${before ? `# 以前的摘要\n${before}\n\n` : ""}# 对话\n${talk}`;
  const { summary } = await gate.json({ use: SUMMARIZE.use, system: SUMMARIZE.system, user, schema: SUMMARIZE.schema, longest: SUMMARIZE.longest }, caller);
  return withoutNumbers(summary);
};

// ---------- 图片转文字 ----------

export const imageToText: ImageToText = async (image, gate, caller) => {
  const { text } = await gate.json({ use: TRANSCRIBE.use, system: TRANSCRIBE.system, user: `手机主人：${OWNER}`, images: [image], schema: TRANSCRIBE.schema, longest: TRANSCRIBE.longest }, caller);
  return text.trim();
};
