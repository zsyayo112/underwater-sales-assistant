// 内存版的查资料。建的时候就锁定给谁看，模型改不了，所以它主动去查价格也查不到。
import type { Lookup, MaterialHit } from "../shared/contracts";
import type { Fact, Material } from "../shared/types";
import { OWNER } from "./names";
import { bare, coverage, splitLongLine, unique } from "./text";

/** 每个收件人都能看的有效记录才算能看。使用者自己什么都能看 */
export const canSee = (fact: Fact, readers: string[]) =>
  readers.every(r => r === OWNER || (fact.status === "有效" && fact.audience.includes(r)));

const isOwnerOnly = (readers: string[]) => readers.every(r => r === OWNER);

const GOOD_ENOUGH = 0.34;

/** 查的词和这段话有多对得上，对不上是 0。每个词分开比；一次查好几个词时，有一个词完整对上就算查到，对上得多的排前面 */
function relevance(query: string, text: string): number {
  const terms = query.split(/[\s，,。、？?！!；;]+/).filter(t => bare(t));
  if (!terms.length) return 1;
  const all = bare(text);
  const scores = terms.map(t => (all.includes(bare(t)) ? 1 : coverage(t, text) * 0.8));
  const average = scores.reduce((a, b) => a + b, 0) / terms.length;
  return scores.includes(1) || average >= GOOD_ENOUGH ? average : 0;
}

function best<T>(items: T[], query: string, textOf: (item: T) => string, most: number): T[] {
  return items
    .map(item => ({ item, score: relevance(query, textOf(item)) }))
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, most)
    .map(x => x.item);
}

/** 命中的那一行，连同前后各一行。直接从原文截，保证一字不差。太长的行先切开，一行就是一整份材料的也不会整份给出去 */
function paragraphs(m: Material): { material: Material; line: string; text: string }[] {
  let at = 0;
  const lines = m.text.split("\n").flatMap(line => {
    const pieces = splitLongLine(line).map(piece => ({ from: at, to: (at += piece.length) }));
    at++; // 换行
    return pieces;
  });
  const slice = (from: number, to: number) => m.text.slice(lines[Math.max(0, from)]!.from, lines[Math.min(lines.length - 1, to)]!.to).trim();
  return lines.map((_, i) => ({ material: m, line: slice(i, i), text: slice(i - 1, i + 1) })).filter(p => p.line);
}

export interface LookupSource {
  facts: Fact[];
  materials: Material[];
  /** 公司和产品说明 */
  product: string;
}

/** readers 是最后会看到稿子的每一个人，经人转交时转交的人也算 */
export function openLookup(source: LookupSource, readers: string[]): Lookup {
  const facts = source.facts.filter(f => canSee(f, readers));
  const titleOf = (id: string) => source.materials.find(m => m.id === id);

  const wholeMaterials = (query: string): MaterialHit[] =>
    best(source.materials.flatMap(paragraphs), query, p => p.line, 12)
      .map(p => ({ materialId: p.material.id, title: p.material.title, time: p.material.time, text: p.text }));

  /** 别人只能看到自己能看的那几条记录引用的原话，整份材料不给 */
  const quotedOnly = (query: string): MaterialHit[] => {
    const quotes = facts.flatMap(f => f.quotes.map(q => ({ ...q, words: `${f.subject} ${q.text}` })));
    return best(quotes, query, q => q.words, 12).map(q => ({ materialId: q.materialId, title: titleOf(q.materialId)?.title ?? "", time: titleOf(q.materialId)?.time ?? null, text: q.text }));
  };

  return {
    facts: query => best(facts, query, f => `${f.topic} ${f.subject} ${f.statement} ${f.quotes.map(q => q.text).join(" ")}`, query.trim() ? 20 : facts.length),
    materials: isOwnerOnly(readers) ? wholeMaterials : quotedOnly,
    product: query => best(unique(source.product.split(/\n+/).map(l => l.trim()).filter(Boolean)), query, l => l, 6),
  };
}
