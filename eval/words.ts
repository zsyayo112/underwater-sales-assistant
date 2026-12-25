// 打分用的文字工具。同一个意思有很多种写法，先换成一种写法再比，才不会把说法不同的当成错的。

const DIGITS: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
const CAPITALS: Record<string, string> = { 壹: "一", 贰: "二", 叁: "三", 肆: "四", 伍: "五", 陆: "六", 柒: "七", 捌: "八", 玖: "九", 拾: "十", 佰: "百", 仟: "千", 萬: "万" };

/** 十七 → 17，六点八 → 6.8，6.8 → 6.8 */
function readNumber(text: string): number {
  if (/^[\d,.]+$/.test(text)) return Number(text.replaceAll(",", ""));
  const [whole = "", decimal] = text.split("点");
  let total = 0;
  let last = 0;
  for (const c of whole) {
    if (UNITS[c]) {
      total += (last || 1) * UNITS[c];
      last = 0;
    } else last = last * 10 + (DIGITS[c] ?? 0);
  }
  return Number(`${total + last}${decimal ? `.${[...decimal].map(c => DIGITS[c]).join("")}` : ""}`);
}

/**
 * 换成同一种写法：去空格，全角变半角，"七号墩""P07""7#"都变成"7号墩"，"两座"变成"2座"。
 * "周一五点"里的"一"不能并到"五点"里去，"六点八万"也不能当成六点钟，所以单独排除。
 * 两个数字之间的空格要留着，否则"12/21 5点"会粘成"215点"；"68 000"是例外，那是一个数。
 */
export function plain(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(?<![a-z\d_])p-?0*(\d)(?!\d)/g, "$1号墩")
    .replace(/(\d)\s+(?=\d{3}(?!\d))/g, "$1")
    .replace(/(?<!\d)\s+|\s+(?!\d|\s)/g, "")
    .replace(/\s+/g, " ")
    .replace(/[壹贰叁肆伍陆柒捌玖拾佰仟萬]/g, c => CAPITALS[c]!)
    .replace(/(?<=\d)[·•](?=\d)/g, ".")
    .replace(/(?<!周|星期|礼拜)(?:[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])(?=号|页|座|列|栏|墩|个|台|套|面|侧|月|日|秒|分|点(?![零一二三四五六七八九]))/g, n => String(readNumber(n)))
    .replace(/(\d)(?:#|号桥)?墩/g, "$1号墩")
    .replace(/(\d)#/g, "$1号墩");
}

/** 只留字和数字，用来核对"这句话在不在原文里"，标点和空格抄错了不算错 */
export const bare = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** 切成半句，标点留在末尾，问号要用来认出"这是在问"。68,000 中间的逗号不能切，否则漏掉价格 */
export const clauses = (text: string) => text.split(/(?<=[。；;！!？?\n])|(?<=[，,])(?!\d{3})/).filter(s => s.trim());

/** 切成整句 */
export const sentences = (text: string) => text.split(/(?<=[。！!？?\n])/).filter(s => s.trim());

export interface Amount {
  raw: string;
  /** "几万""五位数"这种说不出准数的是 null，但仍然算提到了价格 */
  yuan: number | null;
}

const NUMBER = "(?:\\d[\\d,]*(?:\\.\\d+)?|[零一二两三四五六七八九十百千半几]+(?:点[零一二三四五六七八九]+)?)";
/** 后面跟着这些字，说的是数量，不是钱 */
const NOT_MONEY = "(?![多余来]?(?:张|份|次|像素|帧|米|字|人|条|公里|吨|小时|年))";
/** "千万别""千万要"说的不是钱 */
const NOT_BEWARE = "(?!千万(?:别|不|要|记|注意|小心|莫|勿))";
const PRICE_WORD = /价|费|钱|报|预算|金额|合计|总共/;

/** 找出文字里所有金额，换算成元。六万八、6 万 8、不到七万、68000、6.8w 都要认得 */
export function amounts(text: string): Amount[] {
  let rest = plain(text);
  const found: Amount[] = [];
  const take = (pattern: string, read: (m: string[]) => number | null | undefined) => {
    rest = rest.replace(new RegExp(pattern, "g"), (raw: string, ...m: unknown[]) => {
      const yuan = read(m.map(x => (typeof x === "string" ? x : "")));
      if (yuan === undefined) return raw;
      found.push({ raw, yuan });
      return "■";
    });
  };
  const exact = (n: string, times: number) => (n.includes("几") ? null : Math.round(readNumber(n) * times));

  take(`${NOT_BEWARE}(${NUMBER})万(?:([\\d一二三四五六七八九])(千|百)?(?![.座个号页点月日台套]))?(?:元|块)?${NOT_MONEY}`, ([n = "", tail, unit]) => {
    // 六七万：两个数字挨着又没有"十"，说的是六万到七万之间
    if (/^[一二三四五六七八九]{2}$/.test(n)) return (readNumber(n[0]!) + readNumber(n[1]!)) * 5_000;
    const base = exact(n, 10_000);
    return base === null ? null : base + (tail ? readNumber(tail) * (unit === "百" ? 100 : 1_000) : 0);
  });
  take(`(?<![\\d.])(${NUMBER})w(?![a-z\\d])`, ([n = ""]) => exact(n, 10_000));
  // 4k、8k 是画面大小，不是钱
  take("(?<![\\d.])(\\d+(?:\\.\\d+)?)k(?![a-z\\d])", ([n = ""]) => (Number(n) > 8 ? Number(n) * 1_000 : undefined));
  take(`(?:¥|\\$|rmb|人民币)(${NUMBER})`, ([n = ""]) => exact(n, 1));
  take(`(${NUMBER})(千|百)?(?:元|块钱)`, ([n = "", unit]) => exact(n, unit === "千" ? 1_000 : unit === "百" ? 100 : 1));
  take("[四五六七]位数", () => null);
  // 光秃秃的一个数：带千分位、以 00 结尾、或者旁边在说价钱，才当成钱。文件名和时间里的数字不算
  const priced = PRICE_WORD.test(rest);
  take("(?<![\\d:./_a-z-])(\\d{1,3}(?:,\\d{3})+|[1-9]\\d{3,6})(?![\\d:./_a-z%-]|万|年|月|日|号|张|份|次|米|像素|帧|字|条|个|人|秒|分)", ([n = ""]) =>
    n.includes(",") || n.endsWith("00") || (priced && !/^20\d\d$/.test(n)) ? readNumber(n) : undefined);
  return found;
}
