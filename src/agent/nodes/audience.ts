// 能告诉谁。在场的人、说话的人由代码从材料格式上看；点名要给谁由模型提，代码再到原话里核对。
import type { Fact, Material, Person, Todo, Topic } from "../../shared/types";
import { amounts, amountsIn, isKnown, spokenHints, talksPrice } from "../../shared/money";
import { OWNER, type Roster } from "../names";
import type { Follow } from "../prompts";
import { linesOf, unique } from "../text";
import { listen } from "./who";

/** 说到这些字眼的，一律只给使用者自己看 */
const INTERNAL = /底价|成本价?|利润|毛利|保密|别外传|别往外说|不对外|内部(价|商量|消息|说|定)/;

const NOT = "(?:别|不要|不能|勿|甭|不让|不给|瞒着)";
const GIVE = "(?:给|发|报|告诉|找|问|转|交|请|让|催|约|回复|通知|抄送|同步)";
const ASK = "(?:来电|说|问|要|想|提|讲|让我|给我|跟我|找我)";

/** "先别告诉某某"：不管瞒的是谁，都不往外多说 */
const HUSHED = new RegExp(`${NOT}[^，。；！？\\n]{0,6}(?:告诉|说|讲)`);

const halves = (text: string) => text.split(/[，,。；;！!？?\n]/).filter(s => s.trim());

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const someCall = (roster: Roster, name: string) => `(?:${roster.callsOf(name).map(escape).join("|")})`;

/** 原话里点名要给他，或者就是他自己来问、来要的 */
function namedIn(text: string, name: string, roster: Roster): boolean {
  const call = someCall(roster, name);
  const pattern = new RegExp(`${GIVE}[^，。；！？\\n]{0,8}${call}|${call}[^，。；！？\\n]{0,4}${ASK}`);
  return halves(text).some(h => pattern.test(h));
}

/** 原话说了别给他。"某某那边让他自己去说，你别直接发"：后半句没写名字，说的是前半句那个人 */
export function keptFrom(text: string, name: string, roster: Roster): boolean {
  const call = someCall(roster, name);
  const direct = new RegExp(`${NOT}[^，。；！？\\n]{0,10}${call}|${call}[^，。；！？\\n]{0,8}${NOT}`);
  const nobody = new RegExp(`${NOT}[^，。；！？\\n]{0,6}(?:发|给|说|讲|放|提|告诉|报)`);
  const parts = halves(text);
  return parts.some((h, i) => direct.test(h) || (nobody.test(h) && !roster.mentionedIn(h).length && i > 0 && new RegExp(call).test(parts[i - 1]!)));
}

export interface Said {
  topic: Topic;
  /** 这件事的名字和说法，都是模型写的 */
  statement: string;
  /** 几句原话连在一起 */
  words: string;
  /** 原话里说"这个数"的，是他自己前面刚说的那几句；没这么说就是空的 */
  before: string;
  secret: boolean;
  rule: boolean;
  /** 模型提的名单 */
  audience: string[];
  /** 每一句都亲口说过或听到的人。从材料格式上看得出来才写，光是模型说的不算 */
  insider: string | null;
  /** 说的时候在场的人，也是从材料格式上看出来的 */
  present: string[];
}

/** 说法里写了原话没有的价。原话是他说的，不等于模型补上去的这个价他也知道 */
const addsPrice = ({ statement, words, before }: Said) =>
  amounts(statement).some(a => !isKnown(a, amountsIn([words, before])) && !spokenHints(words, [a.yuan]).length);

interface Around {
  materials: Material[];
  people: Person[];
  /** 公司和产品说明 */
  product: string;
  roster: Roster;
}

const wordsOf = (f: Fact) => `${f.statement}\n${f.quotes.map(q => q.text).join("\n")}`;

/** 造东西的部门，一般只有自己公司才有。别的部门客户那边也常有 */
const MAKERS = "研发|固件|开发|软件|硬件|算法|生产|测试";
const TEAM = new RegExp(`^(?:${MAKERS}|技术|工程|产品|售后|商务|财务)(?:部门|部|团队|组|同事|那边)?`);

/** 这几个字开头说的是哪个部门 */
export const teamAt = (text: string) => TEAM.exec(text)?.[0] ?? null;

export const COMPANY = /[一-龥]{2,12}?(?:有限公司|公司|集团|科技|股份)/g;
/** 名字里真正认得出是哪家的那几个字，例如"某某水下科技有限公司"里的"某某" */
export const shortName = (name: string) => name.replace(/(?<=.{2})(水下|智能|工程|科技|技术|服务|信息|设备|建设|销售|股份|集团|有限|责任|公司).*$/, "");

/** 是不是自己公司：说明里写着，或者开头就是自己公司的简称 */
export function isOurs(org: string, product: string): boolean {
  const own = shortName(product.match(COMPANY)?.[0] ?? "");
  return Boolean(org) && (product.includes(org) || (own.length >= 2 && org.startsWith(own)));
}

/**
 * 公司里的部门。客户那边也可能有：外单位的人就是这个部门的，或者有人说"我们研发部"的，都不敢认。使用者自己说的"我问下我们研发"不算。
 * 不是造东西的部门，例如"工程部"，材料里出现过就不敢认。
 */
function isOwnTeam(name: string, { materials, people, product, roster }: Around): boolean {
  if (teamAt(name) !== name) return false;
  if (people.some(p => p.org && !isOurs(p.org, product) && `${p.org} ${p.role ?? ""}`.includes(name))) return false;
  const isMaker = new RegExp(`^(?:${MAKERS})`).test(name);
  const theirs = new RegExp(`(?:我们|咱们|咱|我)(?:那边|这边|单位|公司|的)?${escape(name)}`);
  return materials.every(m => {
    if (!`${m.title} ${m.by} ${m.text}`.includes(name)) return true;
    if (!isMaker) return false;
    const voices = listen(m, {}, roster);
    const isHers = m.kind === "note" && (!m.by || roster.nameOf(m.by) === OWNER);
    return isHers || linesOf(m.text).every((l, i) => !theirs.test(l.text) || voices[i]!.speaker === OWNER);
  });
}

/** 材料里从来没说过价该问谁时，待办里就这么写 */
export const PRICER = "管价的同事";

/** 公司里管价的同事：使用者自己记过"怎么算，问某姐"，某姐又不是外单位的人 */
export function setsOurPrice(name: string, facts: Fact[], { people, product, roster }: Around): boolean {
  if (name === PRICER) return true;
  if (people.some(p => p.name === name && p.org && !isOurs(p.org, product))) return false;
  const askHer = new RegExp(`问[^，。；！？\\n]{0,4}${someCall(roster, name)}`);
  return facts.some(f => f.who === OWNER && f.topic === "价格" && /怎么(?:算|报|收)/.test(wordsOf(f)) && askHer.test(wordsOf(f)));
}

/** 是不是自己公司的人 */
export const isColleague = (name: string, facts: Fact[], around: Around) => setsOurPrice(name, facts, around) || isMate(name, facts, around);

/** 不管价的同事 */
const isMate = (name: string, facts: Fact[], around: Around) => isOwnTeam(name, around) || isListedColleague(name, around) || isOurHelper(name, facts);

/** 使用者自己说过"我得去找我们做某某的"，那"做某某的同事"就是自己公司的 */
function isOurHelper(name: string, facts: Fact[]): boolean {
  const work = /^(.{2,8})的同事$/.exec(name)?.[1];
  if (!work) return false;
  const ours = new RegExp(`(?:我们|咱们)(?:公司|这边|那边)?${escape(work)}`);
  return facts.some(f => f.who === OWNER && f.quotes.some(q => ours.test(q.text)));
}

/** 卡片上写着是自己公司的，而且原话里真有公司的名字，不是模型猜的 */
const isListedColleague = (name: string, { people, product }: Around) =>
  people.some(p => p.name === name && p.org && isOurs(p.org, product) && (!p.quotes?.length || p.quotes.some(q => q.text.includes(shortName(p.org!)))));

const actionOf = (t: Todo) => t.key.split("|")[1];

/** 使用者记的是"（他）让我带一段……"：事情是他交代的，他当然知道 */
const ASKED_ME = /(?:让|叫|请|托)我(?!们)/;

/**
 * 要去问同事、回同事，就得让他知道说的是什么事。这是唯一会往名单里加人的地方，带着价的、内部的、要瞒人的事都不加：
 * - 部门和同事，只加这条待办依据的那几条。他来问客户那边的事，客户要什么也加上，不然答不了他。
 * - 客户问我们、我们自己也不知道的，要去问某个部门，那一句问的什么也加上。材料里提到过"财务"，分不清是哪边的，也算。
 * - 管价的同事，也加依据的那几条，不然不知道另外还加了什么；还有现在要做哪几处，和价怎么算、怎么给（"单独发我，抬头写某某"）。
 * - 外单位的人，只加使用者自己记下来、现在正要去问他的那个问题，和他自己让她做的那件事。
 */
export function tellAsked(facts: Fact[], todos: Todo[], around: Around, follow: Record<string, Follow> = {}): Fact[] {
  const asks = todos.filter(t => t.to && !t.removed);
  const names = unique(asks.map(t => t.to!));
  const pricers = names.filter(name => setsOurPrice(name, facts, around));
  const mates = names.filter(name => !pricers.includes(name) && isMate(name, facts, around));
  const curious = mates.filter(name => facts.some(f => follow[f.id] === "要回答" && f.who === name && asks.some(t => t.to === name && actionOf(t) === "发送" && t.factIds.includes(f.id))));
  const whoNeeds = (f: Fact): string[] => {
    const citing = asks.filter(t => t.factIds.includes(f.id));
    const cited = citing.map(t => t.to!);
    const hushed = HUSHED.test(wordsOf(f));
    const forPrice = (f.topic === "价格" ? cited.filter(name => pricers.includes(name)) : f.topic === "范围" && !f.rule ? pricers : [])
      .filter(name => name !== PRICER || !hushed); // 不知道是谁，要瞒的可能就是他
    if (f.rule || hushed || talksPrice(wordsOf(f))) return forPrice;
    const herQuestion = f.who === OWNER && follow[f.id] === "没问清" ? citing.filter(t => actionOf(t) === "询问").map(t => t.to!) : [];
    const theirQuestion = follow[f.id] === "要回答" ? citing.filter(t => actionOf(t) === "询问" && teamAt(t.to!) === t.to).map(t => t.to!) : [];
    const hisRequest = f.quotes.some(q => ASKED_ME.test(q.text)) ? cited.filter(name => name === f.who) : [];
    return [...forPrice, ...cited.filter(name => mates.includes(name) || pricers.includes(name)), ...herQuestion, ...theirQuestion, ...hisRequest, ...(f.topic === "客户要什么" ? curious : [])];
  };
  return facts.map(f => {
    const names = f.status === "有效" && !f.confirmedByUser ? whoNeeds(f) : [];
    if (!names.length || INTERNAL.test(wordsOf(f)) || amounts(wordsOf(f)).length) return f;
    return { ...f, audience: unique([...f.audience, ...names.filter(name => !keptFrom(wordsOf(f), name, around.roster))]) };
  });
}

/** 这件事本身有没有不能说的地方 */
const isSealed = (said: Said) => INTERNAL.test(said.words) || INTERNAL.test(said.statement) || addsPrice(said);

const ASKING = /[吗么？?]|能不能|可不可以|行不行|是不是/;

/** 原话说了"这个数可以报给他"，许的是前面刚说的那个数。后面常跟着一句嘱咐，嘱咐归嘱咐，许了的照样算 */
export function permittedBy(said: Said, roster: Roster): string[] {
  if (!said.before || isSealed(said) || ASKING.test(said.words)) return [];
  return roster.mentionedIn(said.words).filter(name => name !== OWNER && name !== said.insider && namedIn(said.words, name, roster) && !keptFrom(said.words, name, roster));
}

/** 旁边另一句说了"这个数可以报给他"，这一条能不能也告诉他 */
export const mayAlsoTell = (said: Said, name: string, roster: Roster) => !isSealed(said) && !keptFrom(said.words, name, roster);

export const isPrivate = (said: Said) => said.topic === "价格" || said.secret || talksPrice(said.words) || talksPrice(said.statement);

/**
 * 当面说的事，在场的人可以知道；价格和内部商量的事，只能告诉本来就知道的人，和原话里点名的人。
 * 模型提的名字核对不上就去掉，一个都不剩就是只有使用者自己能看。
 */
export function guardAudience(said: Said, roster: Roster): string[] {
  if (isSealed(said)) return [];
  const present = isPrivate(said) ? [] : said.present;
  return unique([...said.audience.map(call => roster.nameOf(call)), ...present, said.insider]).filter((name): name is string => {
    if (!name || name === OWNER) return false;
    if (name === said.insider) return true;
    if (keptFrom(said.words, name, roster)) return false;
    if (present.includes(name)) return true;
    // "别写公司名，我拿去给某工看"：要给他看的是资料，不是这句嘱咐
    return !said.rule && namedIn(said.words, name, roster);
  });
}
