// 回答提问、压缩对话、图片转文字。
import type { z } from "zod";
import type { Answer, AnswerInput, ImageToText, Summarize } from "../shared/contracts";
import type { Fact, Quote } from "../shared/types";
import { datesIn, fixWeekdays, showTime, weekday, wrongWeekdays } from "./dates";
import { isDown, realError } from "./errors";
import { amounts, amountsIn, flat, isKnown } from "../shared/money";
import { OWNER } from "./names";
import { ANSWER, SUMMARIZE, TRANSCRIBE } from "./prompts";
import { askJson, askWithTools, type Desk, foundSoFar } from "./run";
import { clauses, sentences } from "./text";
import { openToolbox, type Toolbox } from "./tools";

const MOST_QUOTES = 6;
/** 一眼看得完的一句，最多这么多字 */
const GLANCE = 60;

type Reply = z.infer<typeof ANSWER.schema>;

// ---------- 回答 ----------

export const answer: Answer = async (input, gate, caller) => {
  // 每次提问都要重新查，不用存过的
  const desk: Desk = { gate, caller, once: (_key, make) => make() };
  const box = openToolbox(input.lookup, input.now);
  const question = [
    `现在：${showTime(input.now)}`,
    `提问的人：${OWNER}`,
    ...(input.summary ? [`更早聊过的，只用来了解前后文：${input.summary}`] : []),
    `问题：${input.question}`,
  ].join("\n");
  const history = input.recent.map(t => ({ fromOwner: t.role === OWNER, text: t.text }));

  const first = await askWithTools(desk, ANSWER, question, box, history);
  if (!first) return { text: "查了好几遍，还没找到准确的说法。你可以换个问法，或者直接看材料。", quotes: [], suggestMaterial: null };
  let reply = first;
  const problems = checkReply(reply, input, box);
  if (problems.length) {
    const again = `${question}${foundSoFar(box) || "\n\n什么都没查到。"}\n\n# 你刚才的回答\n${JSON.stringify(reply)}\n\n# 问题，请改好\n${problems.map(p => `- ${p}`).join("\n")}`;
    // 没改成也不要紧，用原来那份，safeText 会把不能说的拦下来
    reply = await askJson(desk, ANSWER, again).catch(e => { if (isDown(realError(e))) return first; throw e; });
  }
  const facts = box.factsOf(reply.facts);
  return { text: safeText(reply, facts, input, box), quotes: evidence(reply, facts, box), suggestMaterial: reply.suggest?.trim() || null };
};

const DONT_KNOW = /没有|没查到|没找到|不知道|不清楚|查不到|没说|没提/;

/** 回答里的数，只能来自这次查到的内容和她自己的问题。聊天里以前说过的数可能已经不能用了 */
function strangePrice(text: string, input: AnswerInput, box: Toolbox): string | null {
  const known = amountsIn([input.question, ...box.found]);
  return amounts(text).find(a => !isKnown(a, known))?.raw ?? null;
}

/** 记录里还开着口的说法，只是提到这个数，不是在报价 */
const STILL_OPEN = /没定|没算|没说|要问|重新|怎么算|不能|不算/;

/** 问到、答到的价里，记录上已经不能用的那一条。后来又有人照同一个数报了价，就不算 */
function oldPrice(reply: Reply, input: AnswerInput): { raw: string; fact: Fact } | undefined {
  for (const amount of amountsIn([input.question, reply.text])) {
    const same = input.lookup.facts(amount.raw).filter(f => f.topic === "价格" && isKnown(amount, amounts(f.statement)));
    const fact = same.find(f => f.status === "已过时");
    if (fact && !same.some(f => f.status === "有效" && !STILL_OPEN.test(f.statement))) return { raw: amount.raw, fact };
  }
}

const SAID_NO = /不能|不可以|不算|不作数|过时|作废|用不了|没法[用报]|重新|别[再拿用报按]|不要[再用报按]/;
/** 说还能照着用的几种说法。里面的价先换成 ■ */
const SAID_YES = /(?:能|可以)(?:再|继续|接着|直接|照样|就|还|先)*(?:用(?![的到来])|报(?!告))|(?:[按照]着?|(?:能|可以|就|还|先|直接)[拿用])(?:■|这个[数价]|原来|原价|老价|它)|(?:还|就|又)是■|■[^■]{0,6}(?:有效|作数|照旧)|^(?:是的?|对的?|能|可以|行|没错)$/;

/** 半句里有这些字，就不是在说"现在能照着用"：不能用、等她算好才能用、上回是按这个报的 */
const OTHERWISE = /[不没别未才等]|(?<![按照拿用])(?:原来|上次|上回|当时|当初|之前|以前)/;

/** 旧价又被说成能用了，或者只报了旧价，没说它不能用。只看第一句和说到这个价的半句 */
function revives(text: string): boolean {
  const plain = amounts(text).reduce((t, { raw }) => t.replaceAll(raw, "■"), flat(text));
  const first = clauses(sentences(plain)[0] ?? "");
  const isYes = (c: string) => !OTHERWISE.test(c) && SAID_YES.test(c.replace(/[\p{P}\s]+$/u, ""));
  return !SAID_NO.test(plain) || clauses(plain).some(c => (first.includes(c) || c.includes("■")) && isYes(c));
}

function checkReply(reply: Reply, input: AnswerInput, box: Toolbox): string[] {
  const price = strangePrice(reply.text, input, box);
  const old = oldPrice(reply, input);
  const [date] = wrongWeekdays(reply.text, input.now);
  const proven = reply.facts.length + reply.quotes.length > 0 && box.quotesOf([...reply.facts, ...reply.quotes]).length > 0;
  return [
    ...(price ? [`“${price}”在查到的内容里找不到，不能写`] : []),
    ...(old && revives(reply.text) ? [`“${old.raw}”已经不能用了：${(old.fact.reason ?? "后来有了新的说法").replace(/。$/, "")}。她刚说的新情况听起来和当初一样，也不能说又能用了，要等管价的人重新给。请明说它还不能用，再说该去问谁`] : []),
    ...(date ? [`${date.day} 是${weekday(date.day)}，不是${date.saidWeekday}`] : []),
    ...(!proven && !DONT_KNOW.test(reply.text) ? ["没有写依据的编号。查到了就写上编号，没查到就直说材料里没有"] : []),
  ];
}

const SAID_OLD = /过时|不算|不能用|不能再|不能直接|不作数|作废|原来|之前|以前|后来|改成|变了|取代/;

function safeText(reply: Reply, facts: Fact[], input: AnswerInput, box: Toolbox): string {
  if (!reply.text.trim()) return "没找到能回答的内容。你可以换个问法，或者直接看材料。";
  const price = strangePrice(reply.text, input, box);
  if (price) return "这个数我在材料里没查到准确的说法，不敢乱说。你可以换个问法，或者直接看材料。";
  const dead = oldPrice(reply, input);
  // 提醒过还说旧价能用，就不用它写的了，照记录说
  if (dead && revives(reply.text)) return [`${dead.raw}现在不能用。${(dead.fact.reason ?? "后来有了新的说法").replace(/。$/, "")}。`, ...(reply.suggest?.trim() ? ["你刚说的新情况，先记成材料，再重新整理一遍。"] : [])].join("\n");
  const old = facts.find(f => f.status === "已过时" && f.id !== dead?.fact.id);
  // 问到过时的说法，回答里却没提，由代码补一句，免得她照着旧的去说
  if (old && !SAID_OLD.test(reply.text)) return `${reply.text.trim()}\n要注意：“${old.statement}”已经不算数了，${(old.reason ?? "后来有了新的说法").replace(/。$/, "")}。`;
  return fixWeekdays(reply.text.trim(), input.now);
}

/** 出处。先放它点名的原话，再放用到的记录的原话 */
function evidence(reply: Reply, facts: Fact[], box: Toolbox): Quote[] {
  const quotes = [...box.quotesOf(reply.quotes), ...facts.flatMap(f => f.quotes)].map(({ materialId, text }) => ({ materialId, text }));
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

const WHEN = /(?:本|这|下|上)?个?(?:周|星期|礼拜)[一二三四五六日天]|(?:今|明|后|昨|前)天|\d{1,2}\s*[:：]\s*\d{2}|(?:\d{1,2}|[一二三四五六七八九十]{1,3})\s*(?:月|号|日|点半?)(?!墩|楼|桥|机|线)/g;

/** 金额和日期会变，留在摘要里以后会被当真，所以由代码再去掉一遍 */
function withoutNumbers(text: string): string {
  let plain = text;
  for (const { raw } of datesIn(text, "2026-01-01")) plain = plain.replaceAll(raw, "某天");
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
