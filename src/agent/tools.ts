// 起草和回答能用的 4 个工具：查记录、查原话、查产品资料、算日期。都只能查，不能改。
import { tool } from "langchain";
import { z } from "zod";
import type { Lookup, MaterialHit } from "../shared/contracts";
import { type Fact, PRODUCT_ID, type Quote } from "../shared/types";
import { addDays, calendar, dayOf, isTime, nearestYear, showTime, weekday } from "./dates";

/** 给模型看的编号很短，抄起来不容易错：R 是记录，Y 是原话，C 是产品资料 */
class Labels<T> {
  private items: { key: string; item: T }[] = [];

  constructor(private letter: string, private keyOf: (item: T) => string) {}

  of(item: T): string {
    const key = this.keyOf(item);
    let i = this.items.findIndex(x => x.key === key);
    if (i < 0) i = this.items.push({ key, item }) - 1;
    return `${this.letter}${i + 1}`;
  }

  get(label: string): T | undefined {
    const m = new RegExp(`^${this.letter}(\\d+)$`).exec(label.trim());
    return m ? this.items[Number(m[1]) - 1]?.item : undefined;
  }
}

export interface Toolbox {
  /** 能用的工具。一个都没有，就是要用的已经全给它了，直接写就行 */
  tools: ReturnType<typeof makeTools>;
  /** 给模型看的一行。known 里的记录和工具查到的用同一套编号 */
  show(fact: Fact): string;
  factsOf(labels: string[]): Fact[];
  /** 编号换成原话：可以是工具查到的原话、产品资料，也可以是记录 */
  quotesOf(labels: string[]): Quote[];
  /** 已经查到的文字，提问时直接给的也在里面。工具用满以后靠它接着写 */
  found: string[];
  /** 不用查、写在提问里直接给它的 */
  give(text: string): void;
  /** found 里头几段是直接给的。提问里已经写着，不用再抄一遍 */
  readonly given: number;
}

/** 只有回答提问时才要的 */
interface ForAsking {
  /** 每查完一次报一声：查的什么词、找到几条 */
  looked?(words: string, found: number): void;
  /** 记录后面写上能告诉谁 */
  audience?: boolean;
}

const mayTell = (fact: Fact) => (fact.status !== "有效" ? "" : fact.audience.length ? `；能告诉：${fact.audience.join("、")}` : "；谁都不能告诉");

const readable = (fact: Fact, audience = false) => {
  const doubt = fact.status === "有效" ? "" : `【${fact.status}${fact.reason ? `：${fact.reason}` : ""}】`;
  return `${fact.subject}：${fact.statement}${doubt}（${fact.who ?? "听不出是谁"}，${showTime(fact.time)}${audience ? mayTell(fact) : ""}）`;
};

export type ToolName = "find_facts" | "find_quotes" | "find_product" | "calc_date";
const ALL_TOOLS: ToolName[] = ["find_facts", "find_quotes", "find_product", "calc_date"];

export const NOT_FOUND = "没有查到。";
/** 没写要查什么时，最多给这么多条记录 */
const MOST_BLANK = 20;
/** 查一次原话，最多带回来这么多字。材料再长，一问也花不了多少钱 */
const LONGEST_FOUND = 6_000;

/** 按先后留，字数够了就停。最前面那条对得最上，总要留下 */
function withinLimit(hits: MaterialHit[]): MaterialHit[] {
  let length = 0;
  return hits.filter((h, i) => (length += h.text.length) <= LONGEST_FOUND || i === 0);
}

export function openToolbox(lookup: Lookup, today: string, known: Fact[] = [], give = ALL_TOOLS, more: ForAsking = {}): Toolbox {
  const facts = new Labels<Fact>("R", f => f.id);
  const hits = new Labels<MaterialHit>("Y", h => `${h.materialId} ${h.text}`);
  const product = new Labels<string>("C", p => p);
  const found: string[] = [];
  let given = 0;
  known.forEach(f => facts.of(f));

  const show = (f: Fact) => `${facts.of(f)}. ${readable(f, more.audience)}`;
  const remember = (title: string, lines: string[], words?: string) => {
    const text = lines.length ? lines.join("\n") : NOT_FOUND;
    found.push(`${title}\n${text}`);
    if (words !== undefined) more.looked?.(words.trim() || "全部内容", lines.length);
    return text;
  };

  const exact = (label: string): Quote[] => {
    const hit = hits.get(label);
    if (hit) return [{ materialId: hit.materialId, text: hit.text }];
    const line = product.get(label);
    if (line) return [{ materialId: PRODUCT_ID, text: line }];
    return facts.get(label)?.quotes ?? [];
  };

  return {
    show,
    found,
    give: text => void (given = found.push(text)),
    get given() { return given; },
    factsOf: labels => labels.map(l => facts.get(l)).filter(f => f !== undefined),
    quotesOf: labels => labels.flatMap(exact),
    tools: makeTools({
      facts: q => remember(`查记录“${q}”`, lookup.facts(q).slice(0, q.trim() ? undefined : MOST_BLANK).map(show), q),
      quotes: q => remember(`查原话“${q}”`, withinLimit(lookup.materials(q)).map(h => `${hits.of(h)}.《${h.title}》${showTime(h.time)}\n${h.text}`), q),
      product: q => remember(`查产品资料“${q}”`, lookup.product(q).map(p => `${product.of(p)}. ${p}`), q),
      date: (day, add) => remember(`算日期 ${day} ${add}`, [calcDate(day, add, today)]),
    }).filter(t => give.includes(t.name as ToolName)),
  };
}

interface Find {
  facts(query: string): string;
  quotes(query: string): string;
  product(query: string): string;
  date(day: string, add: number): string;
}

// 参数都给默认值：格式一不对，框架会把一大段英文报错发给模型，白白多跑一轮
const Query = z.object({ query: z.string().default("").describe("要查的词，两三个就够，用空格隔开") });

const makeTools = (find: Find) => [
  tool(({ query }) => find.facts(query), { name: "find_facts", description: "查整理好的记录：现在的情况、期限、规则、谁说的。先用它。", schema: Query }),
  tool(({ query }) => find.quotes(query), { name: "find_quotes", description: "查材料原文，返回一字不改的原话。记录里没有，或者要核对原话时用。", schema: Query }),
  tool(({ query }) => find.product(query), { name: "find_product", description: "查公司和产品资料：标准配置有什么、哪些要选配、能不能做到。资料里没写的不能答应。", schema: Query }),
  tool(({ day, add }) => find.date(day, add), {
    name: "calc_date",
    description: "算日期和周几。写日期之前用它核对，不要自己算。",
    schema: z.object({
      day: z.string().default("今天").describe("哪一天，写成 2026-01-05、1/5 或者“今天”"),
      add: z.number().int().default(0).describe("往后几天，往前用负数"),
    }),
  }),
];

function calcDate(day: string, add: number, today: string): string {
  const short = /(\d{1,2})\s*[/月-]\s*(\d{1,2})/.exec(day);
  const from = isTime(day) ? dayOf(day) : short ? nearestYear(Number(short[1]), Number(short[2]), today) : /今天|现在/.test(day) || !day ? dayOf(today) : null;
  if (!from) return "看不懂这个日期，请写成 2026-01-05 这样。";
  const target = addDays(from, add);
  return `${target} 是${weekday(target)}，写成 ${Number(target.slice(5, 7))}/${Number(target.slice(8))}（${weekday(target)}）。往后两周：${calendar(target, 14)}`;
}
