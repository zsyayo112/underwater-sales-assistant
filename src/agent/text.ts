// 处理文字的小工具：算编号、切行、核对原话、比两句话像不像。
import { createHash } from "node:crypto";

/** 内容一样，算出来就一样。存过的结果靠它找回来，记录的编号也靠它保持不变 */
export const fingerprint = (...parts: unknown[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 16);

/** 只留下字和数字，同时记住每个字在原文的哪个位置，找到以后才能换回原文 */
function letters(text: string) {
  let plain = "";
  const at: number[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}]/gu)) {
    const same = m[0].normalize("NFKC").toLowerCase();
    plain += same;
    for (let i = 0; i < same.length; i++) at.push(m.index);
  }
  return { plain, at };
}

/** 去掉空格和标点，只比字 */
export const bare = (text: string) => letters(text).plain;

/** 忽略空格标点去找，返回在原文里的起止位置 */
function findLoosely(text: string, words: string, after = 0): [number, number] | null {
  const all = letters(text);
  const want = bare(words);
  if (want.length < 2) return null;
  let from = all.plain.indexOf(want);
  while (from >= 0 && all.at[from]! < after) from = all.plain.indexOf(want, from + 1);
  if (from < 0) return null;
  const last = all.at[from + want.length - 1]!;
  return [all.at[from]!, last + String.fromCodePoint(text.codePointAt(last)!).length];
}

/** 模型爱用省略号把两截话接起来。中间隔得太远就不是一句话了 */
const LONGEST_GAP = 200;

/**
 * 在原文里核对一句话，返回原文里的那一段，一字不改。
 * 先逐字找，再忽略空格标点找，最后把省略号两边分开找。找不到返回 null。
 */
export function findQuote(text: string, quote: string): string | null {
  const wanted = quote.trim();
  if (wanted && text.includes(wanted)) return wanted;
  const whole = findLoosely(text, wanted);
  if (whole) return text.slice(...whole);

  const parts = wanted.split(/…+|\.{3,}/).filter(p => bare(p).length >= 2);
  if (parts.length < 2) return null;
  const first = findLoosely(text, parts[0]!);
  if (!first) return null;
  let end = first[1];
  for (const part of parts.slice(1)) {
    const next = findLoosely(text, part, end);
    if (!next || next[0] - end > LONGEST_GAP) return null;
    end = next[1];
  }
  return text.slice(first[0], end);
}

export const pairs = (text: string) => {
  const s = bare(text);
  return new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2)));
};

const PLAIN = "的了是在我你您他她它们这那就也都还没不要会能可以一个有和到把给被让跟对为什么吗呢吧啊上下里前后来去说看做好请谢再先等再很太多少时候现已经如果就只最点儿";

/** "可以""这个""我们"到处都有，撞上了说明不了什么 */
export const isPlain = (pair: string) => [...pair].every(c => PLAIN.includes(c));

/** 两句话有多像，0 到 1。中文没有空格，按相邻两个字来比。拿同一句和很多句比时，先算好这一句的，会快很多 */
export function similarTo(a: string): (b: string) => number {
  const x = pairs(a);
  return b => {
    const y = pairs(b);
    if (!x.size || !y.size) return bare(a) === bare(b) && bare(a) ? 1 : 0;
    let both = 0;
    for (const p of y) if (x.has(p)) both++;
    return (2 * both) / (x.size + y.size);
  };
}
export const similarity = (a: string, b: string): number => similarTo(a)(b);

/** 要找的词有多少能在这段话里找到，0 到 1 */
export function coverage(words: string, text: string): number {
  const x = pairs(words);
  const s = bare(text);
  if (!x.size) return bare(words) && s.includes(bare(words)) ? 1 : 0;
  return [...x].filter(p => s.includes(p)).length / x.size;
}

/** 切成整句，标点留在句末 */
export const sentences = (text: string) => text.split(/(?<=[。！!？?；;\n])/).filter(s => s.trim());

/** 切成半句。68,000 中间的逗号不能切，不然会漏掉一个价 */
export const clauses = (text: string) => text.split(/(?<=[。！!？?；;\n])|(?<=[，,、])(?!\d{3})/).filter(s => s.trim());

/** 一行太长就按句子再分，免得一整段粘进来的文字没法切。转写的录音常常一个标点都没有，一句自己就超长，那就按字数切 */
const LONGEST_LINE = 400;
const LONG_PIECE = new RegExp(`[^]{1,${LONGEST_LINE}}`, "gu");

/** 切出来的几截连起来就是原来那一行，一个字都不少 */
export function splitLongLine(line: string): string[] {
  if (line.length <= LONGEST_LINE) return [line];
  const out: string[] = [];
  for (const s of line.split(/(?<=[。！!？?；;])/).flatMap(s => s.match(LONG_PIECE) ?? [])) {
    const last = out.at(-1);
    if (last !== undefined && last.length + s.length <= LONGEST_LINE) out[out.length - 1] = last + s;
    else out.push(s);
  }
  return out;
}

export interface Line {
  /** 从 1 数起，模型靠它说"在哪一行" */
  no: number;
  text: string;
}

export const linesOf = (text: string): Line[] =>
  text.split(/\r?\n/).flatMap(splitLongLine).map((t, i) => ({ no: i + 1, text: t }));

/** 按行切成约 size 个字一段，不切断一行。一行自己就超长时，单独成一段 */
export function cut(lines: Line[], size: number): Line[][] {
  const pieces: Line[][] = [];
  let length = 0;
  for (const line of lines) {
    if (!pieces.length || length + line.text.length > size) {
      pieces.push([]);
      length = 0;
    }
    pieces.at(-1)!.push(line);
    length += line.text.length;
  }
  return pieces.filter(p => p.some(l => l.text.trim()));
}

/** 分批，每批最多 size 个 */
export const batches = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

export const unique = <T>(items: T[]): T[] => [...new Set(items)];

/** 模型常把该写的原因写成空的，这时换成一句能看懂的 */
export const orElse = (text: string | null | undefined, otherwise: string): string => text?.trim() || otherwise;

/** 按某个特征分组，组和组内都保持原来的先后 */
export function groupBy<T, K>(items: T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}
