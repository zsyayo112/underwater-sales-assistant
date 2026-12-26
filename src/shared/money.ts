// 认出文字里的钱。同一个数有很多种说法：3.5 万、三万五、3 万 5、35000、3.5w、不到四万。

export interface Amount {
  /** 文字里的写法 */
  raw: string;
  /** 换算成元；"好几万""五位数""九折"说不出准数，是 null */
  yuan: number | null;
}

const CAPITALS: Record<string, string> = { 壹: "一", 贰: "二", 叁: "三", 肆: "四", 伍: "五", 陆: "六", 柒: "七", 捌: "八", 玖: "九", 拾: "十", 佰: "百", 仟: "千", 萬: "万" };

/** 全角变半角，大写变小写，去掉空格和换行。拆成两行写的价也能认出来 */
export const flat = (text: string) =>
  text.normalize("NFKC").toLowerCase()
    .replace(/[壹贰叁肆伍陆柒捌玖拾佰仟萬]/g, c => CAPITALS[c]!)
    .replace(/\s+/g, "")
    .replace(/(?<=\d)[·•。](?=\d)/g, ".");

const DIGITS: Record<string, number> = { 〇: 0, 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

/** 十七 → 17，三点五 → 3.5，35,000 → 35000。带"几"的说不出准数 */
export function toNumber(text: string): number | null {
  if (/[几数]/.test(text)) return null;
  if (/^[\d.,]+$/.test(text)) return Number(text.replaceAll(",", ""));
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

const NUM = "(\\d[\\d,]*(?:\\.\\d+)?|[〇零一二两三四五六七八九十百千几数]+(?:点[〇零一二三四五六七八九]+)?)";
const ONE = "([\\d一二两三四五六七八九])";
/** 后面跟着这些字，说的是数量或时间，不是钱。"二十万人民币""二十万行不行""二十万年底付""二十万里还要买船"说的就是钱 */
const COUNTED = "(?![多余来几]?(?:像素|张|份|次(?!日)|米|人(?!民币)|字|公里|吨|小时|分钟|秒|帧|条(?!件)|座|台|个|位|页|年(?![底初前后费])|级|号|墩|点|天|度|倍|行(?!不行|吗|么|吧|的话)|户|套))";
/** "一万零二十帧"：万后面还有数的，要看完整个数才知道数的是什么 */
const FRAMES = "(?![〇零一二两三四五六七八九十百千\\d]+(?:帧|像素))";
const MORE = "[多余来几]?";
const YUAN = "(?:元|块钱|块)?";

/** 三四万：两个挨着的数字又没有"十"，说的是一个范围 */
const isRange = (n: string) => /^[一二三四五六七八九]{2}$/.test(n);

function wan(n: string, tail: string | undefined, unit: string | undefined, scale: number): number | null {
  const base = isRange(n) ? null : toNumber(n);
  if (base === null) return null;
  const rest = tail ? toNumber(tail)! * (unit === "百" ? 100 : 1000) : 0;
  return Math.round(base * scale + rest);
}

type Reader = (groups: (string | undefined)[]) => number | null | undefined;

/** 先认带单位的大数，再认小的。只编译一次，长材料里要用上万遍 */
const PATTERNS = ([
  [`${NUM}亿${YUAN}${COUNTED}`, ([n]) => wan(n!, undefined, undefined, 100_000_000)],
  // "千万别"说的不是钱
  [`(?!千万(?:别|不|要|记|注意|小心|莫|勿))${NUM}${MORE}万${FRAMES}零?(?:${ONE}(千|百)?${COUNTED}(?![月日/:.\\d]))?${YUAN}${COUNTED}`, ([n, tail, unit]) => wan(n!, tail, unit, 10_000)],
  [`(?<![\\d.a-z])${NUM}w(?![a-z\\d])`, ([n]) => wan(n!, undefined, undefined, 10_000)],
  // 4k、8k 是画面大小，不是钱
  ["(?<![\\d.a-z])(\\d+(?:\\.\\d+)?)k(?![a-z\\d])", ([n]) => (Number(n) > 8 ? Number(n) * 1000 : undefined)],
  [`(?:¥|\\$|rmb|人民币)${NUM}`, ([n]) => toNumber(n!)],
  [`${NUM}(千|百)?${MORE}(?:元(?!桥|素|件|器)|块钱)`, ([n, unit]) => plainYuan(n!, unit)],
  // "一块去""两块屏"说的不是钱，所以光一个"块"字时，前面得是像样的数
  [`(\\d{2,}|[〇零一二两三四五六七八九十百千几数]*[十百千])(千|百)?${MORE}块(?!区|地|板|牌|石|状|头|屏)`, ([n, unit]) => plainYuan(n!, unit)],
  ["[三四五六七八]位数", () => null],
  ["(?:\\d(?:\\.\\d)?|[一二三四五六七八九]{1,2})折(?!叠|断|返|线)", () => null],
] as [string, Reader][]).map(([pattern, read]) => [new RegExp(pattern, "g"), read] as const);

const plainYuan = (n: string, unit: string | undefined) => wan(n, undefined, undefined, unit === "千" ? 1000 : unit === "百" ? 100 : 1);

/** 旁边在说价钱时，光秃秃的一个数也当成钱 */
const BARE_NUMBER = new RegExp("(?<![\\d:./_a-z-])(\\d{1,3}(?:,\\d{3})+|[1-9]\\d{3,6})(?![\\d:./_a-z%-]|万)" + COUNTED + "(?![月日])", "g");
const BARE_CHINESE = new RegExp(`(?<![〇零一二两三四五六七八九十百千万几第])([一二两三四五六七八九]千[一二三四五六七八九]?百?|[一二两三四五六七八九]百[一二三四五六七八九]?十?)(?![〇零一二两三四五六七八九十百千万])${COUNTED}`, "g");

/** "贵单位""评价"里也有这些字，但不是在说钱 */
const PRICE_WORD = /(?<!评|代)价(?!值)|收费|费用|经费|多少钱|块钱|预算|折扣|打折|优惠|便宜|太贵|贵了|成本|利润|金额|差旅/;

/** 记录里还开着口的、只是估的、说别这么开的，只是提到这个数，不是在报价。回答的检查和页面上划旧价，用的是这同一条 */
export const STILL_OPEN = /没定|没算|没说|要问|重新|怎么算|不能|不算|口头|估|别[再按用报开拿照写填]/;

/** 这句话是不是在说价钱，不管有没有数字 */
export const talksPrice = (text: string) => PRICE_WORD.test(flat(text)) || amounts(text).length > 0;

const HAS_NUMBER = /[\d〇零一二两三四五六七八九十百千几数]/;

/** 1920×1080 是画面大小。旁边在说报价时，里面的数会被当成光秃秃的价 */
const PICTURE_SIZE = /(?<![\d.])\d{3,5}[×x*]\d{3,5}(?![\d.]|元|块|万)/g;

/** 找出文字里所有的钱 */
export function amounts(text: string): Amount[] {
  let rest = flat(text).replace(PICTURE_SIZE, "□");
  if (!HAS_NUMBER.test(rest)) return [];
  const priced = PRICE_WORD.test(rest) || /报/.test(rest);
  const found: Amount[] = [];
  const take = (pattern: RegExp, read: Reader) => {
    rest = rest.replace(pattern, (raw: string, ...m: unknown[]) => {
      const yuan = read(m.slice(0, 3).map(x => (typeof x === "string" ? x : undefined)));
      if (yuan === undefined) return raw;
      found.push({ raw, yuan });
      return "■";
    });
  };
  for (const [pattern, read] of PATTERNS) take(pattern, read);
  const isYear = (n: string) => /^(19|20)\d\d$/.test(n);
  take(BARE_NUMBER, ([n]) => (n!.includes(",") || n!.endsWith("00") || (priced && !isYear(n!)) ? toNumber(n!) : undefined));
  if (priced) take(BARE_CHINESE, ([n]) => shortNumber(n!));
  return found;
}

/** 找很多段话里的钱。一行一行分开找，不然上一行结尾的数会和下一行开头的粘成另一个数 */
export const amountsIn = (texts: string[]): Amount[] => texts.flatMap(t => t.split("\n").flatMap(amounts));

/** 这个数在不在已知的数里。三万五和 35000 算同一个；"好几万"这种只能比写法 */
export const isKnown = (a: Amount, known: Amount[]) => known.some(k => (a.yuan === null ? k.raw === a.raw : k.yuan === a.yuan));

/** 三千五 → 3500，八百五 → 850：最后一个数字省掉了单位 */
function shortNumber(n: string): number {
  const m = /^(.)(千|百)(.)?$/.exec(n);
  if (!m) return toNumber(n)!;
  return DIGITS[m[1]!]! * UNITS[m[2]!]! + (m[3] ? (DIGITS[m[3]] ?? 0) * (UNITS[m[2]!]! / 10) : 0);
}

/** 35,000 和 3.5 都只看 "35"：口头常常只说这两个数 */
const headDigits = (yuan: number) => String(yuan).replace(/\.?0+$/, "").replace(".", "");

const BARE_SPOKEN = new RegExp(`((?<![\\d.a-z〇零一二两三四五六七八九十百千第/:-])(?:\\d{2,3}|\\d\\.\\d{1,2})|(?<![〇零一二两三四五六七八九十百千第点])(?:[一二三四五六七八九]{2,3}|[一二三四五六七八九]点[一二三四五六七八九]{1,2}))(?![\\d.〇零一二两三四五六七八九十百千万a-z%/:-])${COUNTED}(?![月日])`, "g");

/** 光说"三五那个""按 3.5 报"，不带单位，也是在说这个价 */
export function spokenHints(text: string, secrets: (number | null)[]): string[] {
  const heads = new Set(secrets.filter(y => y !== null).map(headDigits).filter(h => h.length >= 2));
  if (!heads.size) return [];
  const digits = (raw: string) => [...raw].map(c => (/\d/.test(c) ? c : DIGITS[c] ?? "")).join("").replace(/0+$/, "");
  return [...flat(text).matchAll(BARE_SPOKEN)].map(m => m[1]!).filter(raw => heads.has(digits(raw)));
}
