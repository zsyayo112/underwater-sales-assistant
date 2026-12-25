// 中文换行。浏览器会在任意两个字中间换，人名、词会断成两截；这里先切成小块，只让它在块和块之间换。

/** 按句号、分号切开，一句占一行 */
export const sentences = (text: string) => text.match(/[^。！？；]+[。！？；”）]*/g) ?? [text];

/** 按标点切成短句。开头很短的"注意："跟着后面那句走，不单独占一行 */
export const phrases = (text: string) => text.match(/(?:[^，。；：？！]{1,4}：)?[^，。；：？！]+[，。；：？！”）]*|[，。；：？！]+/g) ?? [text];

/** 大约占几个汉字宽：数字、字母、空格算半个 */
export const widthOf = (text: string) => [...text].reduce((sum, char) => sum + (char > "\u2e80" ? 1 : 0.5), 0);

interface Piece {
  text: string;
  isWord: boolean;
}

const cutter = new Intl.Segmenter("zh", { granularity: "word" });
const escape = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 先把人名挑出来，剩下的按浏览器自带的词典切成词 */
function pieces(text: string, names: string[]): Piece[] {
  // 长的放前面，不然"王工程师"会先被"王工"切掉一半
  const pattern = names.filter(Boolean).toSorted((a, b) => b.length - a.length).map(escape).join("|");
  const parts = pattern ? text.split(new RegExp(`(${pattern})`)) : [text];
  return parts.flatMap((part, index) => {
    // 正则带括号时，split 会把挑出来的人名放在第 1、3、5……个
    if (index % 2) return [{ text: part, isWord: true }];
    return [...cutter.segment(part)].map(({ segment, isWordLike = false }) => ({ text: segment, isWord: isWordLike }));
  });
}

/** 多半是一截新话的开头，在它们前面换行最自然："把……"、"请他……"、"发给……" */
const HEADS = new Set("把被跟和从向让请按并转发传");
/** 跟着前面的字走，不能放在一行的开头："做好的"、"发给" */
const TAILS = new Set("的了着过吗呢吧们给");
/** 跟着后面的字走，不能留在一行的末尾，也包括数字："不提"、"17 点" */
const LEADS = /(?:^[不没别]|\d)$/;

/**
 * 标点前后交给浏览器，它知道标点不能放在一行的开头。
 * 单个字挨着单个字，多半是词典里没有的词，先不拆；但连着 6 个字都没有能换行的地方，就得拆，
 * 否则这一段比屏幕还宽时，浏览器会随便找个地方断开。
 */
function canBreak(before: Piece, after: Piece, soFar: string): boolean {
  if (!before.isWord || !after.isWord || LEADS.test(before.text) || TAILS.has(after.text)) return false;
  const unbroken = soFar.match(/[\p{L}\p{N}]*$/u)![0].length;
  return before.text.length + after.text.length > 2 || HEADS.has(after.text) || unbroken >= 6;
}

/** 切成小块，只在块和块之间换行 */
export function chunks(text: string, names: string[]): string[] {
  const result = [""];
  let before: Piece | null = null;
  for (const piece of pieces(text, names)) {
    const last = result.length - 1;
    if (before && canBreak(before, piece, result[last]!)) result.push(piece.text);
    else result[last] += piece.text;
    before = piece;
  }
  // 最后只剩一个字的，跟着前面走，不单独占一行
  if (result.length > 1 && result.at(-1)!.match(/[\p{L}\p{N}]/gu)?.length === 1) {
    const tail = result.pop()!;
    result[result.length - 1] += tail;
  }
  return result;
}
