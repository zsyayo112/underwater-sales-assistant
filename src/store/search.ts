// 搜记录、搜原文、搜产品说明。
// 能不能给这个人看，存记录时就写在 readers 里，查的时候先比对它：不该给的根本取不出来。
import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import type { Lookup, MaterialHit } from "../shared/contracts";
import type { Fact, Material } from "../shared/types";

/** 助手的主人，什么都能看 */
const OWNER = "林可";
const MAX_HITS = 30;
/** 问句太长时只看开头，免得搜很久 */
const MAX_QUERY = 200;
const MAX_WORDS = 20;
const LONGEST_PASSAGE = 400;
const ONE_PASSAGE = new RegExp(`[^]{1,${LONGEST_PASSAGE}}`, "gu");

/** 去掉空格、统一全角半角和大小写。"3 万"和"3万"、"12 号"和"１２号"算一样 */
export function tidy(text: string): string {
  return text.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

/** 一条记录里能搜到的文字，包括原话 */
export function factWords(fact: Fact): string {
  return tidy([fact.topic, fact.subject, fact.statement, fact.who ?? "", ...fact.quotes.map(q => q.text)].join("，"));
}

/** 每个字之间加一个空格。词表最短认三个字，"报价"变成"报 价"，两个字的词也能查 */
const spaced = (text: string) => [...text].join(" ");

/** 名字带着引号存、带着引号比，查"小王"就不会碰上"小王明" */
const quoted = (name: string) => JSON.stringify(name);

/** 存内容时一起写好：words 是用来搜的文字，readers 是除了林可还能给谁看 */
export function searchable(kind: string, item: unknown): { words: string | null; readers: string | null } {
  if (kind === "fact") {
    const fact = item as Fact;
    // 只有还有效、而且写明能告诉谁的，才给别人看
    return { words: spaced(factWords(fact)), readers: fact.status === "有效" ? fact.audience.map(quoted).join("\n") : null };
  }
  const material = kind === "material" ? (item as Material) : null;
  return { words: material && !material.removed ? spaced(tidy(material.text)) : null, readers: null }; // 去掉的材料搜不到
}

/** 把问句拆成词：按空格和标点断开；四个字以上的，再两个字两个字地拆，换了说法也找得到 */
export function splitQuery(query: string): string[] {
  const words = query.slice(0, MAX_QUERY).split(/[\s，。、；：？！,;?!"“”‘’()（）《》【】]+/).map(tidy).filter(Boolean);
  const pairs = words
    .filter(word => /\p{Script=Han}/u.test(word) && [...word].length > 3)
    .flatMap(word => [...word].map((char, i, chars) => char + (chars[i + 1] ?? "")).slice(0, -1));
  return [...new Set([...words, ...pairs])].slice(0, MAX_WORDS);
}

/** 一行太长就按句子切；转写的录音常常一个标点都没有，那就按字数切。切出来的连起来还是原来那一行 */
const cutLine = (line: string): string[] =>
  line.length <= LONGEST_PASSAGE ? [line] : line.split(/(?<=[。！!？?；;])/).flatMap(sentence => sentence.match(ONE_PASSAGE) ?? []);

/** 按空行把原文切成段；一段太长，再按行、按句子切开。每段都是原文里连着的一截，一字不改 */
export function passages(text: string): string[] {
  const parts: string[] = [];
  for (const block of text.split(/\n[^\S\n]*\n/)) {
    let part = "";
    for (const piece of block.split(/(?<=\n)/).flatMap(cutLine)) {
      if (part && part.length + piece.trimEnd().length > LONGEST_PASSAGE) {
        parts.push(part);
        part = piece;
      } else part += piece;
    }
    parts.push(part);
  }
  return parts.map(part => part.trim()).filter(Boolean);
}

/** 命中的词越多越靠前，一样多就新的在前；一个词都没命中的不要 */
function best<T>(items: T[], words: string[], textOf: (item: T) => string, timeOf: (item: T) => string | null = () => null): T[] {
  return items
    .map(item => {
      const text = textOf(item);
      return { item, time: timeOf(item) ?? "", hits: words.filter(word => text.includes(word)).length };
    })
    .filter(found => found.hits > 0)
    .sort((a, b) => b.hits - a.hits || b.time.localeCompare(a.time))
    .slice(0, MAX_HITS)
    .map(found => found.item);
}

/** 在词表里找这几个字连在一起的地方 */
const phrase = (text: string) => `"${text.replaceAll('"', '""')}"`;

export function openSearch(db: DatabaseSync, productFile: string): (visitor: string, opts: { projectId: string; to: string }) => Lookup {
  // 一条条看。reader 是 null 就是林可自己在查。每个词最多取 200 条，后存进来的先取
  const oneByOne = db.prepare(`
    select n, body from item
    where visitor = $visitor and kind = $kind and project = $project
      and ($reader is null or instr(readers, $reader)) and words like $like escape '\\'
    order by n desc limit 200`);
  // 加材料时说"不确定是哪个项目"的，页面上看得到，林可自己查也要查得到
  const unplaced = db.prepare(`
    select body from item where visitor = $visitor and kind = 'material' and project is null and words like $like escape '\\'
    order by n desc limit 200`);
  // 记录特别多的项目：先查词表，再对回记录。cross join 定死这个顺序，反过来会慢几百倍
  const byIndex = db.prepare(`
    select item.n, item.body from word_index cross join item on item.n = word_index.rowid
    where word_index match $match and item.visitor = $visitor and item.kind = $kind and item.project = $project
      and ($reader is null or instr(item.readers, $reader))
    order by word_index.rowid desc limit 200`);
  const anyFact = db.prepare("select indexed from item where visitor = ? and kind = 'fact' and project = ? limit 1");
  const oneMaterial = db.prepare("select body from item where visitor = ? and kind = 'material' and id = ?");

  return (visitor, { projectId, to }) => {
    const reader = to === OWNER ? null : quoted(to);

    const likeOf = (word: string) => `%${word.replace(/[\\%_]/g, "\\$&")}%`;

    function find<T>(kind: "fact" | "material", words: string[]): T[] {
      // 一个项目的记录要么全在词表里，要么全不在，看一条就知道
      const useIndex = kind === "fact" && anyFact.get(visitor, projectId)?.indexed === 1;
      const mine = { visitor, kind, project: projectId, reader };
      const found = new Map<unknown, T>();
      for (const word of words.map(spaced)) {
        const rows = useIndex && word.length >= 3
          ? byIndex.all({ ...mine, match: `words : ${phrase(word)}` + (reader === null ? "" : ` AND readers : ${phrase(reader)}`) })
          : oneByOne.all({ ...mine, like: likeOf(word) });
        for (const { n, body } of rows) found.set(n, JSON.parse(body as string) as T);
      }
      return [...found.values()];
    }

    /** 给林可：整个项目的原文都能搜 */
    function anyPassage(words: string[]): MaterialHit[] {
      const loose = words.flatMap(word => unplaced.all({ visitor, like: likeOf(spaced(word)) })).map(row => JSON.parse(row.body as string) as Material);
      const others = [...new Map(loose.map(m => [m.id, { ...m, title: `${m.title}（还没分到哪个项目）` }])).values()];
      return [...find<Material>("material", words), ...others].flatMap(m => passages(m.text).map(text => ({ materialId: m.id, title: m.title, time: m.time, text })));
    }

    /**
     * 材料去掉了、那句话改掉了，就不能再当出处。一句依据都不剩的，还没重新整理之前拿不准，照"待确认"说给她听。
     * 她自己确认过的算数；本来就过时的，还是过时。
     */
    function withLiveQuotes(facts: Fact[]): Fact[] {
      const materials = new Map<string, Material | null>();
      const isLive = ({ materialId, text }: Fact["quotes"][number]) => {
        if (!materials.has(materialId)) {
          const row = oneMaterial.get(visitor, materialId);
          materials.set(materialId, row ? (JSON.parse(row.body as string) as Material) : null);
        }
        const material = materials.get(materialId);
        return !material || (!material.removed && material.text.includes(text));
      };
      return facts.map(fact => {
        const quotes = fact.quotes.filter(isLive);
        if (quotes.length === fact.quotes.length) return fact;
        if (quotes.length || fact.status !== "有效" || fact.confirmedByUser) return { ...fact, quotes };
        return { ...fact, quotes, status: "待确认", reason: "记它的那份材料去掉了，或者那句话改掉了，还没重新整理" };
      });
    }

    /** 给别人：只有他看得到的记录引用过的那几句，而且材料没去掉、那句话也还在 */
    function quotedOnly(words: string[]): MaterialHit[] {
      const quotes = find<Fact>("fact", words).flatMap(fact => fact.quotes);
      return [...new Set(quotes.map(quote => quote.materialId))].flatMap(materialId => {
        const row = oneMaterial.get(visitor, materialId);
        const material = row && (JSON.parse(row.body as string) as Material);
        if (!material || material.removed) return [];
        const sentences = quotes.filter(quote => quote.materialId === materialId && material.text.includes(quote.text)).map(quote => quote.text);
        return [...new Set(sentences)].map(text => ({ materialId, title: material.title, time: material.time, text }));
      });
    }

    return {
      facts(query) {
        const words = splitQuery(query);
        // 什么都没写，就是要全部，照存的先后，最多 200 条
        const found = query.trim() ? best(find<Fact>("fact", words), words, factWords, fact => fact.time) : find<Fact>("fact", [""]).reverse();
        return reader === null ? withLiveQuotes(found) : found;
      },
      materials(query) {
        const words = splitQuery(query);
        return best(to === OWNER ? anyPassage(words) : quotedOnly(words), words, hit => tidy(hit.text), hit => hit.time);
      },
      product: query => best(passages(readFileSync(productFile, "utf8")), splitQuery(query), tidy),
    };
  };
}
