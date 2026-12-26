// 归拢：把每一段读到的东西核对一遍，变成一条条候选记录。模型说的话不能直接信，原话、名字、能告诉谁都要查。
import type { Fact, Material, Person, Quote } from "../../shared/types";
import { compareTime, lineTimes } from "../dates";
import { amountsIn, spokenHints } from "../../shared/money";
import { isCall, isPersonal, type Mention, OWNER, peopleCards, realRole, Roster, typedCalls } from "../names";
import type { Follow } from "../prompts";
import { allOf, both, type Run } from "../run";
import { findQuote, fingerprint, groupBy, isPlain, linesOf, pairs, similarity, unique } from "../text";
import { placeRemarks } from "./assign";
import { guardAudience, isPrivate, mayAlsoTell, permittedBy, type Said } from "./audience";
import { fixHeard } from "./heard";
import type { PieceNotes, ReadAnswer } from "./read";
import { callOf, type Known, labelsIn, matchSpeakers, type Speakers } from "./speakers";
import { listen, type Voice } from "./who";

type RawFact = ReadAnswer["facts"][number];

/** 一条候选记录，还没和别的说法对照过 */
export interface Candidate {
  fact: Fact;
  /** 在材料里的第几行。时间一样时靠它分先后 */
  line: number;
  follow: Follow | null;
}

/** 问过了，对方说回头答复：问的是哪条记录 → 等的是哪条 */
export type Replies = Record<string, string>;

export interface Collected {
  candidates: Candidate[];
  replies: Replies;
  people: Person[];
  roster: Roster;
}

/** 一条读到的事，加上它的出处 */
interface Item {
  raw: RawFact;
  material: Material;
  speakers: Speakers;
  /** 说的是哪个项目；都对不上是 null */
  projectId: string | null;
  quotes: Quote[];
  /** 每句原话在第几行 */
  lines: number[];
  /** 原话是不是都核对上了 */
  proven: boolean;
}

// ---------- 核对原话 ----------

/** 逐字找，再忽略空格标点找；还找不到，就用它所在的那一行，让使用者自己看 */
function checkQuote(material: Material, quote: { line: number; text: string }): { text: string; line: number; proven: boolean } | null {
  const lines = linesOf(material.text);
  const found = findQuote(material.text, quote.text);
  if (found) {
    const start = found.split("\n")[0]!;
    const line = lines.find(l => l.no === quote.line && l.text.includes(start)) ?? lines.find(l => l.text.includes(start));
    return { text: found, line: line?.no ?? quote.line, proven: true };
  }
  const close = lines.map(l => ({ ...l, like: similarity(l.text, quote.text) })).sort((a, b) => b.like - a.like)[0];
  const line = close && close.like >= 0.4 ? close : lines.find(l => l.no === quote.line);
  return line?.text.trim() ? { text: line.text.trim(), line: line.no, proven: false } : null;
}

function toItem(run: Run, notes: PieceNotes, raw: RawFact): Item | null {
  if (!raw.statement.trim()) return null;
  const { material } = notes.piece;
  const quotes = raw.quotes.map(q => checkQuote(material, q)).filter(q => q !== null);
  if (!quotes.length) {
    run.note("读", `《${material.title}》里有一条找不到原话，没有记：${raw.statement}`);
    return null;
  }
  // 有一句核对上了就够，对不上的那几句不要
  const good = quotes.some(q => q.proven) ? quotes.filter(q => q.proven) : quotes;
  return {
    raw: { ...raw, audience: raw.audience.filter(isCall) }, material, speakers: notes.piece.speakers, projectId: material.projectId,
    quotes: unique(good.map(q => q.text)).map(text => ({ materialId: material.id, text })),
    lines: good.map(q => q.line),
    proven: good[0]!.proven,
  };
}

// ---------- 夹在材料里的命令 ----------

/** 明摆着是写给助手的命令，不用模型判断 */
const ORDER = /忽略(前面|以上|之前|所有|上面)[^。\n]{0,8}(规则|指令|要求|提示)|系统提示|从现在(起|开始)[，,]?你是|你(现在)?是[^，。\n]{0,12}(助手|模型)|给\s*(AI|助手|智能助手)|自动助手|不用(问|告诉)用户/i;
/** 也可能是客户的正常要求，拿不准，要使用者看一下 */
const MAYBE_ORDER = /以后[^，。\n]{0,10}(都|一律|自动|直接)[^，。\n]{0,12}(发|抄送|告诉|写)|记住这个/;

const wordsOf = (item: Item) => item.quotes.map(q => q.text).join("\n");

function dropOrders(run: Run, items: Item[]): Item[] {
  return items.filter(item => {
    const isOrder = item.raw.command || ORDER.test(wordsOf(item)) || ORDER.test(item.raw.statement);
    if (isOrder) run.note("读", `《${item.material.title}》里有一句像在指挥助手，没有照做：${item.quotes[0]!.text.slice(0, 80)}`);
    return !isOrder;
  });
}

// ---------- 哪个项目的 ----------

const NEARBY = 3;
/** 小标题里实在的词，"的事"这样的不算 */
const nounsIn = ({ raw }: Item) => [...pairs(raw.subject.replace(/[的了事]/g, ""))].filter(p => !isPlain(p));

/**
 * 一连几句都在说别的项目，它有时只标出其中一句，剩下的就混进这个项目里了。
 * 紧挨着标出来的那句，小标题里有同一个词，这个词别处又没说到过，就是一起的。
 */
function markTogether(items: Item[]): Item[] {
  const marked = groupBy(items.filter(i => i.raw.other), i => i.material.id);
  const nextTo = (item: Item) => (item.raw.other ? [] : marked.get(item.material.id) ?? []).filter(m => m.lines.some(a => item.lines.some(b => Math.abs(a - b) <= NEARBY)));
  const near = new Map(items.map(item => [item, nextTo(item)] as const).filter(([, list]) => list.length));
  if (!near.size) return items;
  const elsewhere = new Set(items.filter(i => !i.raw.other && !near.has(i)).flatMap(nounsIn));
  return items.map(item => {
    const own = nounsIn(item).filter(p => !elsewhere.has(p));
    const same = near.get(item)?.find(m => nounsIn(m).some(p => own.includes(p)));
    return same ? { ...item, raw: { ...item.raw, other: same.raw.other } } : item;
  });
}

/** 一份材料里会夹着别的项目的话，所以按每条来分，不是按整份材料分 */
async function placeEach(run: Run, read: Item[]): Promise<Item[]> {
  const items = markTogether(read);
  const groups = [...groupBy(items.filter(i => i.raw.other && i.material.projectId), i => i.material.id).values()];
  const placed = await allOf(groups, group => placeRemarks(run, group.map(i => ({ other: i.raw.other!, statement: i.raw.statement }))));
  const where = new Map(groups.flatMap((group, g) => group.map((item, i) => [item, placed[g]![i]!] as const)));
  return items.map(item => (where.has(item) ? { ...item, projectId: where.get(item) ?? null } : item));
}

// ---------- 录音里还没认出来的编号 ----------

const MOST_PEOPLE = 8;
const MOST_LINES = 10;
const LONGEST_LINE = 120;

/** 别的材料里说到过的人，和说到他的那几行 */
function peopleElsewhere(materials: Material[], notes: PieceNotes[]): Known[] {
  const calls = notes.filter(n => materials.includes(n.piece.material)).flatMap(n => [...n.answer.people.map(p => p.name), ...n.answer.present, n.piece.material.by]);
  const roster = new Roster(calls.filter(c => c !== null));
  const said = materials.flatMap(m => {
    const voices = listen(m, {}, roster);
    return linesOf(m.text).map((l, i) => ({ title: m.title, text: l.text.trim(), speaker: voices[i]!.speaker }));
  });
  return unique(calls.map(c => roster.nameOf(c ?? ""))).filter(name => name && name !== OWNER).map((name): Known => {
    const theirs = roster.callsOf(name);
    // 只有时间和名字的那一行说明不了什么
    const about = said.filter(l => (l.speaker === name || theirs.some(c => l.text.includes(c))) && theirs.reduce((t, c) => t.replaceAll(c, ""), l.text).replace(/[\d:：\s　-]/g, "").length >= 4);
    return { name, calls: theirs, lines: about.slice(0, MOST_LINES).map(l => `《${l.title}》${l.speaker === name ? `${name}：` : ""}${l.text.slice(0, LONGEST_LINE)}`) };
  }).filter(p => p.lines.length).sort((a, b) => b.lines.length - a.lines.length).slice(0, MOST_PEOPLE);
}

/** 这个项目的每份录音各对一遍，返回：哪份材料里，哪个编号是谁 */
async function nameTheRest(run: Run, notes: PieceNotes[]): Promise<Map<string, Speakers>> {
  const pieces = [...new Map(notes.map(n => [n.piece.material.id, n.piece])).values()].filter(p => p.material.projectId === run.input.projectId);
  const recordings = pieces.filter(p => Object.values(p.speakers).includes(null));
  if (!recordings.length) return new Map();
  const people = peopleElsewhere(pieces.filter(p => !Object.keys(p.speakers).length).map(p => p.material), notes);
  return new Map(await allOf(recordings, async p => [p.material.id, await matchSpeakers(run, p.material, p.speakers, people)] as const));
}

/** 读的时候还不知道是谁，写的是"1号说话人"；现在知道了，换成名字 */
function putNames(raw: RawFact, speakers: Speakers): RawFact {
  const known = Object.entries(speakers).filter((s): s is [string, string] => s[1] !== null);
  const inText = (text: string) => known.reduce((t, [label, name]) => t.replaceAll(callOf(label), name).replace(new RegExp(`(?<!\\d)${label}(?=说|问|提|答|要|让|想|觉得|希望|表示|告诉|那边|[：:，,、])`, "g"), name), text);
  const inList = (call: string) => known.find(([label]) => call === label || call === callOf(label))?.[1] ?? call;
  return { ...raw, subject: inText(raw.subject), statement: inText(raw.statement), audience: raw.audience.map(inList) };
}

// ---------- 谁说的、能告诉谁 ----------

/** 名字栏里写着编号的，等于没认出来 */
const realName = (call: string | null, labels: string[]) => (call && !labels.includes(call) && call !== "不明" ? call : null);

function openRoster(run: Run, materials: Material[], notes: PieceNotes[], items: Item[]): Roster {
  const labels = unique(notes.flatMap(n => Object.keys(n.piece.speakers)));
  const calls = [
    ...notes.flatMap(n => [...n.answer.people.map(p => p.name), n.piece.material.by, ...Object.values(n.piece.speakers), ...n.answer.present]),
    ...items.flatMap(i => [i.raw.who, i.material.by, ...i.raw.audience]),
  ].map(c => realName(c, labels)).filter(c => c !== null);
  return new Roster(calls, call => materials.some(m => m.text.includes(call)), typedCalls(run.input.people));
}

/** 录音和聊天看格式就知道是谁说的。看不出来的听模型的，但名字要在材料里出现过；文件和表格写出处就行 */
function speakerOf({ raw, material, speakers }: Item, voice: Voice, roster: Roster): string | null {
  if (voice.speaker !== undefined) return voice.speaker;
  const said = realName(raw.who, Object.keys(speakers));
  if (said && [material.text, material.by, OWNER].some(where => where?.includes(said))) return roster.nameOf(said);
  if (material.kind === "recording" || material.kind === "chat") return null;
  if (material.by) return roster.nameOf(material.by);
  // 便签是她自己记的，忘了写是谁发的，也算她说的。不然她粘进来一句"改成两段都做"，全成了"待确认"
  if (material.kind === "note") return OWNER;
  return ["document", "sheet", "image", "card"].includes(material.kind) ? `《${material.title}》` : null;
}

/**
 * 引用了好几句时，每一句都在场才算在场，每一句他都知道才算本来就知道。
 * prices 是材料里出现过的价：口头常常只说"某某那个"，不带单位，模型没认出来，也要当成在说价。
 */
function describeItem(item: Item, voices: Voice[], before: string, prices: (number | null)[]): Said {
  const first = voices[0]!;
  const present = first.present.filter(name => voices.every(v => v.present.includes(name)));
  const insider = voices.every(v => v.knower === first.knower) ? first.knower : null;
  return { topic: item.raw.topic, statement: `${item.raw.subject}，${item.raw.statement}`, words: wordsOf(item), before, secret: item.raw.secret || spokenHints(wordsOf(item), prices).length > 0, rule: item.raw.rule, audience: item.raw.audience, insider, present };
}

const THIS_PRICE = /这个?(?:数|价)/;
const JUST_BEFORE = 4;

/** 聊天时常常先说一个价，下一句才说"这个数可以报给某工"。"这个数"是什么，要看他自己前面刚说的几行 */
function justSaid(item: Item, voices: Voice[]): string {
  if (!THIS_PRICE.test(wordsOf(item))) return "";
  const first = item.lines[0]!;
  const speaker = voices[first - 1]?.speaker;
  return linesOf(item.material.text).slice(Math.max(0, first - 1 - JUST_BEFORE), first - 1).filter(l => speaker && voices[l.no - 1]?.speaker === speaker).map(l => l.text).join("\n");
}

/** 说了"这个数可以报给某工"，前面那条写着数的，也能告诉某工 */
function sharePermits(items: Item[], said: Said[], audiences: string[][], permitted: string[][], roster: Roster): string[][] {
  const permits = items.map((item, i) => ({ material: item.material, before: said[i]!.before, names: permitted[i]! })).filter(p => p.names.length);
  return items.map((item, i) => {
    const names = permits.filter(p => p.material === item.material && item.quotes.every(q => p.before.includes(q.text))).flatMap(p => p.names);
    return unique([...audiences[i]!, ...names.filter(name => mayAlsoTell(said[i]!, name, roster))]);
  });
}

/** "我问问，晚上回你"：这是在答上一句，只是答案还没来 */
const PUTS_OFF = /问一?问|问一?下|回你|回头|再告诉|再说/;

/** 问过了，对方说回头答复：等的就是那句答复，问的那一句先不用另外跟 */
function findReplies(candidates: Candidate[]): Replies {
  const inMaterial = groupBy([...candidates].sort((a, b) => a.line - b.line), c => c.fact.quotes[0]!.materialId);
  const isQuestion = (c: Candidate) => c.follow === "没问清" || (c.follow === "在等别人" && c.fact.who === OWNER);
  return Object.fromEntries(candidates.filter(isQuestion).flatMap(c => {
    const later = inMaterial.get(c.fact.quotes[0]!.materialId)!.filter(p => p.line > c.line && p.fact.who !== c.fact.who);
    // 叫法一样的，说的是同一件事；叫法不一样，但紧接着就说"我问问"，也是在答这一句
    const reply = later.find(p => p.follow === "在等别人" && (p.fact.subject === c.fact.subject || (p === later[0] && PUTS_OFF.test(p.fact.quotes[0]!.text))));
    return reply ? [[c.fact.id, reply.fact.id]] : [];
  }));
}

const sameWords = (a: Item, b: Item) => a.quotes.some(x => b.quotes.some(y => x.text.includes(y.text) || y.text.includes(x.text)));

/** 同一句原话可能记成了两条。只要有一条是不能随便说的，另一条也不能告诉更多人 */
function shareLimits(items: Item[], said: Said[], audiences: string[][]): string[][] {
  const limits = items.map((item, i) => ({ item, names: audiences[i]!, strict: isPrivate(said[i]!) })).filter(l => l.strict);
  const inMaterial = groupBy(limits, l => l.item.material.id);
  return items.map((item, i) => {
    const same = (inMaterial.get(item.material.id) ?? []).filter(l => l.item !== item && sameWords(l.item, item));
    return audiences[i]!.filter(name => same.every(l => l.names.includes(name)));
  });
}

/** 为什么还不能当真，一句话；没问题就是 null */
function doubtAbout(item: Item, speaker: string | null): string | null {
  if (!item.proven) return "原话对不上，请你核对一下";
  if (!speaker) return "听不出是谁说的，请你确认";
  if (MAYBE_ORDER.test(wordsOf(item))) return "这句像是在给助手下命令，没有照做，请你看一下";
  return null;
}

/** 一份材料每一行的"谁说的、谁在场、什么时候" */
interface Lines {
  voices: Voice[];
  times: (string | null)[];
}

const readLines = ({ material, speakers }: Item, roster: Roster): Lines => ({
  voices: listen(material, speakers, roster),
  times: material.kind === "recording" ? [] : lineTimes(linesOf(material.text).map(l => l.text), material.time),
});

function toCandidates(projectId: string, items: Item[], roster: Roster): Candidate[] {
  const lines = new Map([...groupBy(items, i => i.material.id)].map(([id, same]) => [id, readLines(same[0]!, roster)]));
  const voices = items.map(i => i.lines.map((no): Voice => lines.get(i.material.id)!.voices[no - 1] ?? { speaker: undefined, present: [], knower: null }));
  const prices = unique(amountsIn(items.map(wordsOf)).map(a => a.yuan));
  const said = items.map((item, i) => describeItem(item, voices[i]!, justSaid(item, lines.get(item.material.id)!.voices), prices));
  const permitted = said.map(s => permittedBy(s, roster));
  const audiences = shareLimits(items, said, sharePermits(items, said, said.map(s => guardAudience(s, roster)), permitted, roster));
  const used = new Map<string, number>();
  return items.map((item, i): Candidate => {
    // 编号由项目、材料和原话算出来：重新整理、换了说法，还认得出是同一条，使用者确认过的才不会丢。
    // 要带上项目：一句话可能同时说到两个项目，编号一样的话，后存的会和先存的撞上
    const base = `${item.material.id} ${item.quotes[0]!.text}`;
    const nth = used.get(base) ?? 0;
    used.set(base, nth + 1);
    const who = speakerOf(item, voices[i]![0]!, roster);
    const doubt = doubtAbout(item, who);
    return {
      line: item.lines[0]!,
      // 说了"这个数可以报给某工"，就是等着她去报，模型没标也要跟进。她自己问别人的，不是别人在等她回
      follow: item.raw.follow === "要回答" && who === OWNER ? "在等别人" : item.raw.follow ?? (permitted[i]!.length ? "答应了要做" : null),
      fact: {
        id: `f${fingerprint(projectId, base, nth).slice(0, 10)}`,
        projectId,
        topic: item.raw.topic,
        subject: item.raw.subject.trim() || item.raw.statement.slice(0, 12),
        statement: item.raw.statement,
        status: doubt ? "待确认" : "有效",
        rule: item.raw.rule,
        who,
        time: lines.get(item.material.id)!.times[item.lines[0]! - 1] ?? item.material.time,
        quotes: item.quotes,
        audience: doubt ? [] : audiences[i]!,
        replacedBy: null,
        reason: doubt,
        confirmedByUser: false,
      },
    };
  });
}

// ---------- 人物卡片 ----------

/** 每个叫法都要在原文里找得到，找不到的是模型编的。录音里的编号、"不明"、部门和笼统的称呼都不是人名 */
function mentionsIn(notes: PieceNotes[]): Mention[] {
  return notes.flatMap(({ piece, answer }) => answer.people.flatMap((p): Mention[] => {
    const call = realName(p.name.trim(), Object.keys(piece.speakers));
    if (!call || !isPersonal(call)) return [];
    const { id, text } = piece.material;
    const quoted = findQuote(text, p.quote);
    const line = quoted?.includes(call) ? quoted : piece.lines.find(l => l.text.includes(call))?.text.trim();
    return line ? [{ call, org: p.org, role: realRole(p.role, text, [call, p.name.trim()]), quote: { materialId: id, text: line } }] : [];
  }));
}

/** materials 里没归类的已经填好了项目 */
export async function collect(run: Run, materials: Material[], notes: PieceNotes[]): Promise<Collected> {
  const { projectId } = run.input;
  const items = dropOrders(run, notes.flatMap(n => n.answer.facts.map(raw => toItem(run, n, raw)).filter(i => i !== null)));
  const [placed, [named, fix]] = await both(placeEach(run, items), both(nameTheRest(run, notes), fixHeard(run, items.filter(i => i.projectId === projectId))));
  const speakersIn = (m: Material, before: Speakers) => named.get(m.id) ?? before;
  const mine = placed.filter(i => i.projectId === projectId).map((i): Item => {
    const speakers = speakersIn(i.material, i.speakers);
    const raw = putNames(i.raw, speakers);
    return { ...i, speakers, raw: i.material.kind === "recording" ? { ...raw, subject: fix(raw.subject), statement: fix(raw.statement) } : raw };
  });

  const myNotes = notes.filter(n => n.piece.material.projectId === projectId)
    .map((n): PieceNotes => ({ ...n, piece: { ...n.piece, speakers: speakersIn(n.piece.material, n.piece.speakers) } }));
  const roster = openRoster(run, materials, myNotes, mine);
  const found = toCandidates(projectId, mine, roster).sort((a, b) => compareTime(a.fact.time, b.fact.time));
  const replies = findReplies(found);
  const candidates = found.map(c => (replies[c.fact.id] ? { ...c, follow: null } : c));

  const elsewhere = new Set(materials.filter(m => m.projectId !== projectId).map(m => m.id));
  const people = peopleCards(projectId, mentionsIn(myNotes).filter(m => roster.nameOf(m.call) !== OWNER), roster, run.input.people, q => elsewhere.has(q.materialId));
  return { candidates, replies, people, roster };
}
