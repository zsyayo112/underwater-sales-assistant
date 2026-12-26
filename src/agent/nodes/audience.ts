// 能告诉谁。在场的人、说话的人由代码从材料格式上看；点名要给谁由模型提，代码再到原话里核对。
import type { Fact, Material, Person, Todo, Topic } from "../../shared/types";
import { amounts, amountsIn, isKnown, spokenHints, talksPrice } from "../../shared/money";
import { OWNER, type Roster } from "../names";
import { unique } from "../text";

/** 说到这些字眼的，一律只给使用者自己看 */
const INTERNAL = /底价|成本价?|利润|毛利|保密|别外传|别往外说|不对外|内部(价|商量|消息|说|定)/;

const NOT = "(?:别|不要|不能|勿|甭|不让|不给|瞒着)";
const GIVE = "(?:给|发|报|告诉|找|问|转|交|请|让|催|约|回复|通知|抄送|同步)";
const ASK = "(?:来电|说|问|要|想|提|讲|让我|给我|跟我|找我)";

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

const TEAM = /^(?:研发|技术|工程|产品|售后|生产|商务|财务)(?:部门|部|团队|组|同事)?/;

/** 这几个字开头说的是哪个部门 */
export const teamAt = (text: string) => TEAM.exec(text)?.[0] ?? null;

/** 公司里的部门。材料里出现过的不算自己人，客户那边也有"工程部" */
const isOwnTeam = (name: string, { materials }: Around) => teamAt(name) === name && !materials.some(m => `${m.title} ${m.by} ${m.text}`.includes(name));

/** 公司里管价的同事：使用者自己记过"怎么算，问某姐"，某姐又不是外单位的人 */
export function setsOurPrice(name: string, facts: Fact[], { people, product, roster }: Around): boolean {
  if (people.some(p => p.name === name && p.org && !product.includes(p.org))) return false;
  const askHer = new RegExp(`问[^，。；！？\\n]{0,4}${someCall(roster, name)}`);
  return facts.some(f => f.who === OWNER && f.topic === "价格" && /怎么(?:算|报|收)/.test(wordsOf(f)) && askHer.test(wordsOf(f)));
}

/** 是不是自己公司的人 */
export const isColleague = (name: string, facts: Fact[], around: Around) =>
  isOwnTeam(name, around) || setsOurPrice(name, facts, around) || around.people.some(p => p.name === name && Boolean(p.org) && around.product.includes(p.org!));

/**
 * 要去问人，就得让他知道问的是什么。这是唯一会往名单里加人的地方，所以只对自己公司的人放开，带着价的、内部的事都不加：
 * 部门只加使用者自己记下来的问题；管价的同事只加现在要做哪几处，和待办里写明了的价怎么算、怎么给（"单独发我，抬头写某某"）。
 */
export function tellAsked(facts: Fact[], todos: Todo[], around: Around): Fact[] {
  const asks = todos.filter(t => t.to && !t.removed);
  const names = unique(asks.map(t => t.to!));
  const teams = names.filter(name => isOwnTeam(name, around));
  const pricers = names.filter(name => setsOurPrice(name, facts, around));
  const whoNeeds = (f: Fact): string[] => {
    const asked = asks.filter(t => t.factIds.includes(f.id)).map(t => t.to!);
    if (f.topic === "价格") return asked.filter(name => pricers.includes(name));
    if (f.rule) return [];
    return [...(f.who === OWNER && !talksPrice(wordsOf(f)) ? asked.filter(name => teams.includes(name)) : []), ...(f.topic === "范围" ? pricers : [])];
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
