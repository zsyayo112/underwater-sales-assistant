// "要不要记成材料"的提议。记下来就成了她自己写的材料，以后都照它整理，所以由代码再核对一遍。
import type { AnswerInput } from "../shared/contracts";
import { amountsIn, flat, isKnown, toNumber } from "../shared/money";
import { addDays, dayOf, datesIn, weekday } from "./dates";
import { bare, clauses, pairs, sentences } from "./text";

const ASKS = /[?？]|[吗呢么吧]$|是不是|有没有|能不能|可不可以|要不要|行不行|对不对|会不会|什么|谁|哪|几[号点时天个份]|多少|怎么|为何/;
/** "他改到周四了，对吗？"：前半句也是在问 */
const TAG = /^(?:对吗|是吗|对吧|是吧|对不对|是不是|没错吧|有这回事吗)$/;
const IF = /的话$|^(?:如果|要是|假如|万一|假设)/;
const plain = (clause: string) => clause.replace(/[\p{P}\s]+$/u, "").trim();

export const isAsking = (question: string) => clauses(question).some(c => ASKS.test(c.trim()) || ASKS.test(plain(c)));

/** 她这句话里，说出一件事的那几句。问的、假设的不算 */
function told(question: string): string {
  return sentences(question).map(sentence => {
    const parts = clauses(sentence);
    if (parts.some(c => TAG.test(plain(c)))) return "";
    return parts.filter(c => !ASKS.test(c.trim()) && !ASKS.test(plain(c)) && !IF.test(plain(c))).join("");
  }).join("").replace(/[，,、；;\s]+$/, "").trim();
}

const RELATIVE: [RegExp, number][] = [[/大前天/, -3], [/(?<!大)前天/, -2], [/昨天/, -1], [/今天/, 0], [/明天/, 1], [/(?<!大)后天/, 2], [/大后天/, 3]];
const weekdaysIn = (text: string) => [...text.matchAll(/(?:周|星期|礼拜)([一二三四五六日天])/g)].map(m => `周${m[1] === "天" ? "日" : m[1]}`);
/** 除了钱和日期，别的数："5 点""三台"。"一起""一下"里的一不算 */
const numbersIn = (text: string) =>
  [...flat(text).matchAll(/\d+(?:\.\d+)?|[二两三四五六七八九十百]+(?=[点号月日天周台座段份个张页次套位人分小])/g)].map(m => toNumber(m[0]));

/** 提议里的数和日期，都要能在她这句话里找到 */
function sameNumbers(words: string, question: string, now: string): boolean {
  const today = dayOf(now);
  const days = [...datesIn(question, now).map(d => d.day), ...RELATIVE.filter(([said]) => said.test(question)).map(([, n]) => addDays(today, n))];
  const weekdays = weekdaysIn(question);
  const near = Array.from({ length: 29 }, (_, i) => addDays(today, i - 14)).filter(day => weekdays.includes(weekday(day)));
  const known = [...days, ...near];
  const dates = datesIn(words, now);
  const rest = dates.reduce((t, d) => t.replace(d.raw, ""), words);
  const prices = amountsIn([question]);
  const numbers = numbersIn(question);
  return dates.every(d => known.includes(d.day))
    && weekdaysIn(rest).every(w => weekdays.includes(w) || days.some(day => weekday(day) === w))
    && amountsIn([rest]).every(a => isKnown(a, prices))
    && numbersIn(amountsIn([rest]).reduce((t, a) => t.replace(a.raw, ""), flat(rest))).every(n => numbers.includes(n));
}

/** 去掉你我他和语气词。转述一句话，差的常常就是这些 */
const core = (text: string) => bare(text.replace(/[他她我你您咱们的了哈啊呀吧呢嘛个说]/g, ""));

/** 材料里已经有这句话。别的字差一个都不算：寄到家里和寄到公司是两回事 */
function isInMaterials(words: string, { lookup }: AnswerInput): boolean {
  // 开头的"某某说"，原话里不会有
  const want = [...pairs(core(words.replace(/^[^，。]{1,6}?(?:说过?|来电|回话)/, "")))];
  return want.length > 0 && lookup.materials(words).flatMap(hit => hit.text.split("\n")).some(line => {
    const have = core(line);
    return want.every(pair => have.includes(pair));
  });
}

/** 整理好的提议。只是在问、材料里已经有的，就不提；数对不上的，用她自己的原话 */
export function checkSuggest(words: string | null | undefined, input: AnswerInput): string | null {
  const said = told(input.question);
  if (!words?.trim() || bare(said).length < 4) return null;
  const kept = sameNumbers(words, input.question, input.now) ? words.trim() : said;
  return isInMaterials(kept, input) ? null : kept;
}
