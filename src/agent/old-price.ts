// 回答里提到的价能不能用。先和记录对数，按换算后的元比，写法不同也是同一个数；再看那句话是怎么说它的。
import type { AnswerInput, Lookup } from "../shared/contracts";
import { type Amount, amounts, amountsIn, flat, isKnown, spokenHints } from "../shared/money";
import type { Fact } from "../shared/types";
import { clauses, sentences, unique } from "./text";

export interface OldPrice {
  /** 她或者回答里的写法 */
  raw: string;
  yuan: number | null;
  fact: Fact;
  /** 现在的价。还没人给新的就是 null */
  now: Fact | null;
}

/** 记录里还开着口的、只是估的、说别这么开的，只是提到这个数，不是在报价 */
const STILL_OPEN = /没定|没算|没说|要问|重新|怎么算|不能|不算|口头|估|别[再按用报开拿照写填]/;
const canUse = (f: Fact) => f.status === "有效" && !STILL_OPEN.test(f.statement);

/** 所有价格记录。一次查回来的条数有上限，所以再按这个数的几种写法各查一遍，记录再多也不会漏 */
function priceRecords(lookup: Lookup, mentioned: Amount[]): Fact[] {
  const ways = mentioned.flatMap(({ raw, yuan }) => [raw, ...(yuan ? [`${yuan / 10_000}万`, String(yuan)] : [])]);
  const found = ["价格", ...unique(ways)].flatMap(words => lookup.facts(words)).filter(f => f.topic === "价格");
  return [...new Map(found.map(f => [f.id, f])).values()];
}

/** 一行里的价都换成记号。长的先换，不然"3.5 万"会先被"5 万"切掉一半 */
const swap = (line: string, sign: (a: Amount) => string) =>
  amounts(line).sort((a, b) => b.raw.length - a.raw.length).reduce((t, a) => t.replaceAll(a.raw, sign(a)), flat(line));

/** 光说"三五那个"，不带单位，也是在说这个价 */
const spokenIn = (text: string, yuan: number | null) =>
  text.split("\n").filter(line => /[报价用按钱]/.test(line)).flatMap(line => spokenHints(swap(line, () => "□"), [yuan]));

/** 这几段话里提到的、记录上已经不能用的价。后来又有人照同一个数报了价，就不算 */
export function oldPrices(texts: string[], lookup: Lookup): OldPrice[] {
  const written = amountsIn(texts);
  const records = priceRecords(lookup, written);
  const has = (f: Fact, a: Amount) => isKnown(a, amountsIn([f.statement]));
  const spoken = amountsIn(records.filter(f => f.status === "已过时").map(f => f.statement))
    .flatMap(({ yuan }) => texts.flatMap(t => spokenIn(t, yuan)).map(raw => ({ raw, yuan })));
  return [...written, ...spoken].flatMap(a => {
    const same = records.filter(f => has(f, a));
    const fact = same.find(f => f.status === "已过时");
    if (!fact || same.some(canUse)) return [];
    return [{ ...a, fact, now: records.find(f => f.id === fact.replacedBy && canUse(f) && amounts(f.statement).length > 0) ?? null }];
  });
}

/** 只有她自己问到、查到的内容里没有的价。可以照着说，不能说可以按它报 */
export function onlyAsked(input: AnswerInput, found: string[]): Amount[] {
  const asked = amountsIn([input.question]);
  if (!asked.length) return [];
  const known = [...amountsIn(found), ...amountsIn(priceRecords(input.lookup, asked).map(f => f.statement))];
  return asked.filter(a => !isKnown(a, known));
}

/** "那还能用吗"：一个数都没提，只能是接着上一句说。上一句里只有一个价，才知道说的是哪个 */
const VAGUE = /^(?:那|就|所以|现在|这个?|那个?|[价数]|它|还|又|再|能|可以|不|行|是|用|报|按|直接|接着|继续|了|的|吗|吧|呢|啊|[\p{P}])+$/u;
export function fullQuestion({ question, recent }: AnswerInput): string {
  if (!VAGUE.test(flat(question))) return question;
  const last = recent.slice(-2).toReversed().map(t => amountsIn([t.text])).find(found => found.length) ?? [];
  return new Set(last.map(a => a.yuan ?? a.raw)).size === 1 ? `${last[0]!.raw}${question}` : question;
}

// ---------- 那句话是怎么说这个价的 ----------
// 要看的价换成 ■，别的价换成 □。只看说到 ■ 的半句，免得新价的"可以报"算到旧价头上。

const PAST = /原来|上次|上回|当时|当初|之前|以前|原先|起初/;
/** 听着像"不能"，其实不是在说这个价不能用：不用重新问、没问题、只是不能让谁看到 */
const HARMLESS = new RegExp([
  "不(?:用|必|需要)(?![了报用按拿■]|$)(?:再|去|重新|另外)*(?:问|算|等|改|找|谈)?", "没有?(?:问题|关系|错|变|毛病|作废|过时|失效)", "不(?:变|含|包括|包含|影响|[只光止仅])",
  "(?:不能|不可以|不要|别)(?:让|给|跟|和|告诉|放|写|发|透|传|带)(?!.*(?:■|报|用)).*$", "别[人的处家]|[特区级分]别|差不多|等[于级]|平等|刚才|人才",
].join("|"), "g");
/** 半句里有这些，就不是在说"现在能照着用"：不能用、等她算好才能用、有人在问能不能用 */
const NOT_NOW = /[不没未别等问吗]|才(?=能|可以|行|好|报|算|用)|重新|(?:了|过|头|[算谈说定]好)[就再](?:能|可以|报|用)|后(?:就|再|才|也)?(?:能|可以|报|用)|(?:要是|如果|除非)[^■]{0,6}(?:说|确认|同意|点头|给)/;

const IT = "(?:■|这个[数价]|原来|原价|老价|旧价|它)";
const ENDING = "[的啊呀哦哈啦吧嘛]?$";
/** 能用、可以接着报。"上次的 ■ 可以接着报"说的是现在，"原来可以报 ■"说的是过去 */
const MAY_USE = new RegExp([
  `(?<!(?:${PAST.source})[就还也是都]*)(?:(?<!可)能|可以|可)(?:再|继续|接着|直接|照样|照|就|还|先|这么|这样|拿来|拿去|给[^■□]{1,4}?)*(?:用(?=${ENDING}|了|■|这个|它|在)|报(?=${ENDING}|了|给|■|这个|它|出|过去|上去))`,
  "(?:能|可以|还|照样|仍然?)(?:算数|作数|有效|沿用|照旧)",
  `(?:接着|继续|照样|照旧|直接|照常|尽管|放心)[用报](?=${ENDING}|了|给|${IT})`,
  "没有?(?:作废|过时|失效)",
].join("|"));
const USE_IT = new RegExp([
  `[按照]着?(?:[老旧]|(?:这|那)个|(?:${PAST.source})的?)*${IT}(?!(?:算|报|说|谈|做)[的过])`,
  `(?:能|可以|就|还|先|直接|继续|接着)[拿用]${IT}(?!.{0,6}比)`,
  `(?<!的)(?:还|就|又|仍)(?:然|旧)?是(?:■|这个[数价]|原来[的那]个?[数价]|原价|老价)`,
  "■[^■□]{0,8}?(?:有效|作数|算数|照旧|照用|没问题|没变|不变|没错|就行|也行|就可以|(?:行|就好|可以)$)",
  "(?:现在|目前)(?:的?(?:报价|价|数))?[就还也]*[是报按用]■",
  "^[那就先还]*(?:[给跟][^■□]{1,5})?(?:先|就|直接|还)?报■",
].join("|"));
const BARE_YES = /^(?:当然|嗯|是的?|对[的啊]?|没错|没问题|好的?|(?:当然)?(?:能|可以|行)[的啊呀]?|有效|还?算数?的?)$/;
const SAID_NO = /不能|不可以|不行|不算|不作数|不再|不用了|作废|过时|失效|用不了|没法[用报]|先?别再?[拿用报按开]|不要再?[用报按拿开]|取代|没定|[要得先去]问|重新[问算报给定]/;

const plain = (clause: string) => clause.replace(/[\p{P}\s]+$/u, "");

/** 半句里在不在说"这个价现在能照着用" */
function isYes(clause: string): boolean {
  const c = plain(clause);
  if (NOT_NOW.test(c.replace(HARMLESS, ""))) return false;
  return MAY_USE.test(c) || (USE_IT.test(c) && !PAST.test(c.replace(new RegExp(`(?<=[按照拿用])(?:${PAST.source})`, "g"), "")));
}

/** 她是在问能不能用。"是不是不能用了"是反着问的，这时答"对"说的是不能用 */
function asksIfUsable(asked: string): boolean {
  const q = asked.replace(/可不可以/g, "可以").replace(/(能|行|算|用|是|好)不\1/g, "$1");
  if (/不能|不行|不可以|不算|不作数|不用|作废|过时|失效|用不了|别/.test(q)) return false;
  if (PAST.test(q) && !/能|可以|行/.test(q)) return false;
  return /(?:能|可以)[^□]{0,8}(?:用|报|行)|■[^□]{0,8}(?:行|有效|算数|作数|可以)|[按报用是]■/.test(q);
}

export interface Said {
  /** 说它现在能用 */
  usable: boolean;
  /** 说清楚了它不能用 */
  dead: boolean;
}

/** 问的是 question，答的是 text，里面怎么说这几个价 */
export function howSaid(text: string, question: string, prices: { raw: string; yuan: number | null }[]): Said {
  const spoken = prices.map(p => p.raw).filter(raw => !amounts(raw).length);
  const mark = (words: string) => words.split("\n")
    .map(line => spoken.reduce((t, raw) => t.replaceAll(raw, "■"), swap(line, a => (isKnown(a, prices) ? "■" : "□")))).join("\n");
  const [asked, said] = [mark(question), mark(text)];
  let about = asked.lastIndexOf("■") > asked.lastIndexOf("□");
  const startedWith = about;
  let usable = false;
  let dead = /■[\s\S]*(?:改成|换成|改为|变成|现在[是报按用])□/.test(said);
  for (const [i, sentence] of sentences(said).entries()) {
    let named = i === 0; // 第一句没写数，说的就是她问的那个；后面的句子要先提到它
    for (const clause of clauses(sentence)) {
      if (clause.includes("■")) about = named = true;
      else if (clause.includes("□")) about = false;
      if (!about) continue;
      if (named && isYes(clause)) usable = true;
      if (SAID_NO.test(clause.replace(HARMLESS, ""))) dead = true;
    }
  }
  const first = plain(clauses(said)[0] ?? "");
  if (!dead && startedWith && BARE_YES.test(first) && asksIfUsable(asked)) usable = true;
  return { usable, dead };
}
