// 同一个人有很多叫法：全名、姓加职务、小某、老某。这里把它们对到同一个名字上。
import { ChatTurn, type Person, type Quote } from "../shared/types";
import { bare, fingerprint, groupBy, unique } from "./text";

/** 使用者的名字，接口里已经写定，这里不再另写一遍 */
export const OWNER: string = ChatTurn.shape.role.options[0]!;

const COMPOUND = "欧阳|上官|司马|诸葛|夏侯|皇甫|尉迟|公孙|慕容|令狐|东方|西门|南宫|端木|司徒";
const TITLES = "工程师|工|总监|总|姐|哥|主任|老师|经理|处长|处|科长|所长|院长|校长|局长|站长|队长|部长|组长|主管|教授|博士|师傅|先生|女士|董事长|董";
const YOUNG_OLD = /^[小老大阿]([一-龥])$/;
const WITH_TITLE = new RegExp(`^(${COMPOUND}|(?![小老大阿])[一-龥])(?:${TITLES})$`);

/** 部门、单位、笼统的称呼，都不是一个具体的人。"群里"常打错成同音字；"某某头像"说的是微信上的一张图 */
const NOT_A_PERSON = /(部|组|方|团队|公司|中心|处里|科室|班|人员|大家|客户|业主|同事|研发|采购|财务|领导|单位|不明|对方|工人|司机|内部|别人|所有人|管理员|负责人|师兄|师弟|师姐|师妹|学生|同学|头像|昵称)$|^群.$/;
export const isPersonal = (call: string) => isCall(call) && !NOT_A_PERSON.test(clean(call));

/** 只有一个字的不是谁的叫法，多半是打错的、听漏的 */
export const isCall = (call: string) => clean(call).length > 1;

/** "某工""小某"这类叫法里的姓；全名返回 null */
const surnameInCall = (call: string) => WITH_TITLE.exec(call)?.[1] ?? YOUNG_OLD.exec(call)?.[1] ?? null;

/** 别人喊他时可能用的叫法："某工""小某"，和名字本身 */
export const mayBeCalled = (name: string) => new RegExp(`${name}|${familyName(name)}(?:${TITLES})|[小老大阿]${familyName(name)}`);

const isFullName = (call: string) => /^[一-龥·]{2,4}$/.test(call) && !surnameInCall(call) && !NOT_A_PERSON.test(call);

const familyName = (name: string) => surnameInCall(name) ?? new RegExp(`^(${COMPOUND})`).exec(name)?.[0] ?? name.slice(0, 1);

/** 去掉名字后面括号里的单位，例如"某某（某公司）" */
const clean = (call: string) => call.replace(/[（(][^）)]*[)）]/g, "").trim();

/** 点名册：任何一种叫法，都能查到统一的名字 */
export class Roster {
  private names = new Map<string, string>();
  private unsure = new Set<string>();

  /**
   * typed 是使用者自己改过的叫法，最优先。
   * inText 判断一个名字在材料正文里出现过没有：只在"谁发的"那一栏出现的全名不拿来当统一的名字，
   * 不然那份材料一去掉，别的材料里同一个人的名字也会跟着变。
   */
  constructor(calls: string[], inText: (call: string) => boolean = () => true, typed: Map<string, string> = new Map()) {
    for (const [call, name] of typed) this.names.set(call, name).set(name, name);
    const all = unique(calls.map(clean)).filter(c => c && !this.names.has(c));
    const fullNames = all.filter(isFullName);
    for (const name of [OWNER, ...fullNames.filter(inText)]) if (!this.names.has(name)) this.names.set(name, name);
    this.addNicknames(all.filter(surnameInCall));
    for (const name of fullNames.filter(n => !this.names.has(n))) {
      const nickname = this.sameFamily(name).filter(surnameInCall);
      this.names.set(name, nickname.length === 1 ? nickname[0]! : name);
    }
  }

  private sameFamily(call: string): string[] {
    return unique([...this.names.values()]).filter(name => familyName(name) === familyName(call));
  }

  /** "阿某"叫的常常是名字里的字，不是姓。名字里带这个字的只有一个人，就是他 */
  private givenName(calls: string[]): string[] {
    if (!calls.every(c => c.startsWith("阿"))) return [];
    const has = unique([...this.names.values()]).filter(name => isFullName(name) && name.slice(1).includes(calls[0]!.slice(1)));
    return has.length === 1 ? has : [];
  }

  /** 同姓的只有一个人，就算同一个人；有两个，不能替使用者猜 */
  private addNicknames(nicknames: string[]) {
    for (const same of groupBy(nicknames, familyName).values()) {
      const family = this.sameFamily(same[0]!);
      const known = family.length ? family : this.givenName(same);
      if (known.length > 1) same.forEach(c => this.unsure.add(c));
      const main = known.length === 1 ? known[0] : known.length === 0 ? formal(same) : null;
      same.forEach(c => this.names.set(c, main ?? c));
    }
  }

  nameOf(call: string): string {
    return this.names.get(clean(call)) ?? clean(call);
  }

  /** 材料里见过这个叫法 */
  knows(call: string): boolean {
    return this.names.has(clean(call));
  }

  isSure(name: string): boolean {
    return !this.unsure.has(name);
  }

  callsOf(name: string): string[] {
    return unique([name, ...[...this.names].filter(([, n]) => n === name).map(([call]) => call)]);
  }

  /** 这段话里，哪些叫法说的是同一个人。写给模型看，免得它把"某工"和"小某"当成两个人 */
  whoIsWho(text: string): string {
    const same = this.mentionedIn(text).map(name => this.callsOf(name).filter(call => text.includes(call))).filter(calls => calls.length > 1);
    return same.length ? `\n# 同一个人的不同叫法\n${same.map(calls => `- ${calls.join(" = ")}`).join("\n")}` : "";
  }

  /** 这段话里提到了哪些人 */
  mentionedIn(text: string): string[] {
    return unique([...this.names].filter(([call]) => call.length >= 2 && text.includes(call)).map(([, name]) => name));
  }
}

/** 没有全名时，用"姓加职务"当名字，比"小某"正式 */
const formal = (calls: string[]) => calls.find(c => WITH_TITLE.test(c)) ?? calls[0]!;

const inQuotes = (card: Person, call: string) => card.quotes.some(q => q.text.includes(call));

/**
 * 从人物卡片里挑出使用者自己填的叫法。
 * 程序写进卡片的每个叫法都带着原话，原话里找不到的就是她填的。程序自己以前写的不能信：
 * 材料去掉以后它们还留在卡片上，会让结果和"只用现在的材料"算出来的不一样。
 */
export function typedCalls(cards: Person[]): Map<string, string> {
  const typed = new Map<string, string>();
  for (const card of cards) {
    // 只在"谁发的"那一栏出现过的人，卡片上没有原话也没有别的叫法，这种不是她填的
    if (!card.quotes.length && !card.aliases.length) continue;
    for (const call of [card.name, ...card.aliases]) if (!inQuotes(card, call)) typed.set(call, card.name);
  }
  return typed;
}

export interface Mention {
  call: string;
  org: string | null;
  role: string | null;
  /** 里面一定有这个叫法 */
  quote: Quote;
}

const MOST_QUOTES = 6;

/** 每个叫法先各留一句原话，typedCalls 靠它分清是谁填的；剩下的位置再放别的 */
function pickQuotes(same: Mention[]): Quote[] {
  const first = unique(same.map(m => m.call)).map(call => same.find(m => m.call === call)!.quote);
  const all = unique([...first, ...same.map(m => m.quote)].map(q => JSON.stringify(q)));
  return all.slice(0, Math.max(MOST_QUOTES, first.length)).map(q => JSON.parse(q) as Quote);
}

/**
 * 每个人原来是哪张卡片，一张卡片只给一个人。
 * 别的项目里的，全名一样才算同一个人："某工""小某"到处都有，多半是另一位，对错了会把那边的单位写给这边的人看。
 */
function oldCards(mentioned: [string, Mention[]][], projectId: string, cards: Person[]): Map<string, Person> {
  const found = new Map<string, Person>();
  const here = cards.filter(p => p.projectIds.includes(projectId));
  const maybe = (name: string) => (isFullName(name) ? [...here, ...cards] : here);
  const pick = (name: string, from: Person[], fits: (p: Person) => boolean) => {
    const card = from.find(p => fits(p) && ![...found.values()].includes(p));
    if (card && !found.has(name)) found.set(name, card);
  };
  for (const [name] of mentioned) pick(name, maybe(name), p => p.name === name);
  for (const [name] of mentioned) pick(name, maybe(name), p => p.aliases.includes(name));
  // 以前只知道叫"某工"，现在才知道全名
  for (const [name, same] of mentioned) pick(name, here, p => same.some(m => clean(m.call) === p.name));
  return found;
}

/**
 * 模型写的"身份"要在这份材料里找得到，而且不是他的名字、叫法。
 * 它写过"等她回话"（把一句话当成了身份），也把名字又抄过一遍。找不到的就空着。
 */
export function realRole(role: string | null, text: string, calls: string[]): string | null {
  const said = role?.trim();
  return said && !calls.includes(said) && bare(text).includes(bare(said)) ? said : null;
}

/**
 * 把这个项目里提到的人整理成卡片。同一个人可能还在别的项目里，那边的原话和叫法要留着：
 * fromElsewhere 用来认出"来自别的项目、现在还在"的原话。
 */
export function peopleCards(projectId: string, mentions: Mention[], roster: Roster, before: Person[], fromElsewhere: (q: Quote) => boolean): Person[] {
  const trimmed = before.map(p => ({ ...p, quotes: p.quotes.filter(fromElsewhere), projectIds: p.projectIds.filter(id => id !== projectId) }));
  const typed = typedCalls(before);
  const mentioned = [...groupBy(mentions, m => roster.nameOf(m.call))].filter(([name]) => name && name !== OWNER);
  const cards = oldCards(mentioned, projectId, before);
  const now = mentioned.map(([name, same]): Person => {
    const old = cards.get(name);
    const card = trimmed.find(p => p.id === old?.id);
    // 别的项目里也有人叫这个，分不清是不是同一位
    const namesake = before.some(p => p !== old && [p.name, ...p.aliases].includes(name));
    const oldCalls = card ? [card.name, ...card.aliases].filter(a => inQuotes(card, a) || typed.get(a) === name) : [];
    // 身份不能是他自己的名字或叫法：模型把只叫了姓的人的身份写成过他的全名
    const calls = new Set([name, ...same.map(m => clean(m.call)), ...oldCalls]);
    const roles = [card?.role, ...same.map(m => m.role)].filter(r => r && !calls.has(r.trim()));
    return {
      id: card?.id ?? `p${(isFullName(name) ? fingerprint(name) : fingerprint(name, projectId)).slice(0, 10)}`,
      name,
      aliases: unique([...same.map(m => clean(m.call)), ...oldCalls]).filter(a => a && a !== name),
      org: card?.org ?? same.find(m => m.org)?.org ?? null,
      role: roles[0] ?? null,
      projectIds: unique([...(card?.projectIds ?? []), projectId]),
      quotes: [...pickQuotes(same), ...(card?.quotes ?? [])],
      sure: old?.sure === true || (roster.isSure(name) && !namesake),
    };
  });
  const stillUsed = trimmed.filter(p => !now.some(n => n.id === p.id) && (p.projectIds.length > 0 || typed.has(p.name)));
  return [...now, ...stillUsed];
}
