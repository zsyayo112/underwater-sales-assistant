// 回答提问、压缩对话、图片转文字。
import type { z } from "zod";
import type { Answer, AnswerInput, ImageToText, Summarize } from "../shared/contracts";
import type { Fact, Quote } from "../shared/types";
import { datesIn, showTime, weekday } from "./dates";
import { amounts, amountsIn, isKnown } from "../shared/money";
import { OWNER } from "./names";
import { ANSWER, SUMMARIZE, TRANSCRIBE } from "./prompts";
import { askJson, askWithTools, type Desk, foundSoFar } from "./run";
import { clauses, unique } from "./text";
import { openToolbox, type Toolbox } from "./tools";

const MOST_QUOTES = 6;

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

  let reply = await askWithTools(desk, ANSWER, question, box, history);
  if (!reply) return { text: "查了好几遍，还没找到准确的说法。你可以换个问法，或者直接看材料。", quotes: [], suggestMaterial: null };
  const problems = checkReply(reply, input, box);
  if (problems.length) {
    const again = `${question}${foundSoFar(box) || "\n\n什么都没查到。"}\n\n# 你刚才的回答\n${JSON.stringify(reply)}\n\n# 问题，请改好\n${problems.map(p => `- ${p}`).join("\n")}`;
    reply = await askJson(desk, ANSWER, again);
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

function checkReply(reply: Reply, input: AnswerInput, box: Toolbox): string[] {
  const price = strangePrice(reply.text, input, box);
  const date = datesIn(reply.text, input.now).find(d => d.saidWeekday && d.saidWeekday !== weekday(d.day));
  const proven = reply.facts.length + reply.quotes.length > 0 && box.quotesOf([...reply.facts, ...reply.quotes]).length > 0;
  return [
    ...(price ? [`“${price}”在查到的内容里找不到，不能写`] : []),
    ...(date ? [`${date.day} 是${weekday(date.day)}，不是${date.saidWeekday}`] : []),
    ...(!proven && !DONT_KNOW.test(reply.text) ? ["没有写依据的编号。查到了就写上编号，没查到就直说材料里没有"] : []),
  ];
}

const SAID_OLD = /过时|不算|不能用|不能再|不能直接|不作数|作废|原来|之前|以前|后来|改成|变了|取代/;

function safeText(reply: Reply, facts: Fact[], input: AnswerInput, box: Toolbox): string {
  if (!reply.text.trim()) return "没找到能回答的内容。你可以换个问法，或者直接看材料。";
  const price = strangePrice(reply.text, input, box);
  if (price) return "这个数我在材料里没查到准确的说法，不敢乱说。你可以换个问法，或者直接看材料。";
  const old = facts.find(f => f.status === "已过时");
  // 问到过时的说法，回答里却没提，由代码补一句，免得她照着旧的去说
  if (old && !SAID_OLD.test(reply.text)) return `${reply.text.trim()}\n要注意：“${old.statement}”已经不算数了，${(old.reason ?? "后来有了新的说法").replace(/。$/, "")}。`;
  return reply.text.trim();
}

/** 出处。先放它点名的原话，再放用到的记录的原话 */
function evidence(reply: Reply, facts: Fact[], box: Toolbox): Quote[] {
  const quotes = [...box.quotesOf(reply.quotes), ...facts.flatMap(f => f.quotes)];
  return unique(quotes.map(q => JSON.stringify({ materialId: q.materialId, text: q.text }))).slice(0, MOST_QUOTES).map(q => JSON.parse(q) as Quote);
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
  const { summary } = await gate.json({ use: SUMMARIZE.use, system: SUMMARIZE.system, user, schema: SUMMARIZE.schema }, caller);
  return withoutNumbers(summary);
};

// ---------- 图片转文字 ----------

export const imageToText: ImageToText = async (image, gate, caller) => {
  const { text } = await gate.json({ use: TRANSCRIBE.use, system: TRANSCRIBE.system, user: `手机主人：${OWNER}`, images: [image], schema: TRANSCRIBE.schema }, caller);
  return text.trim();
};
