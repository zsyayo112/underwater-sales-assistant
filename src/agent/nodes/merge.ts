// 合并：说同一件事的放一起，判断现在听谁的。旧说法留着，写明被哪条取代、为什么。
// 每次都从现在的材料重新算，不在上次结果上累加，所以去掉一份材料，原来的说法会自己回来。
import type { z } from "zod";
import { type Fact, Topic } from "../../shared/types";
import { compareTime, showTime } from "../dates";
import { amounts, amountsIn, isKnown } from "../../shared/money";
import { OWNER, type Roster } from "../names";
import { ANSWERED, type Ask, CONFIRM, CROSS_CHECK, type Follow, MERGE, PROMPT_VERSION, STILL, STILL_ASKS } from "../prompts";
import { allOf, askJson, both, type Run } from "../run";
import { batches, fingerprint, groupBy, orElse, pairs, similarity, similarTo } from "../text";
import { PRICER } from "./audience";
import { sameAsBefore } from "./changes";
import type { Candidate, Replies } from "./collect";

export type Entry = Candidate;

export interface Merged {
  facts: Fact[];
  follow: Record<string, Follow>;
  /** 已经问过、他说了回头答复的：问的是哪条 → 等的是哪条 */
  asked?: Replies;
  /** 情况变了，价要重新问的：说新情况的是哪条 → 原来问价的是哪条 */
  requote?: Record<string, string>;
}

const MOST_AT_ONCE = 40;

// ---------- 使用者确认过的 ----------

/** 新材料和她确认过的说法打架时，原因都用这几个字开头，下次整理靠它认出"还在等她看" */
const CLASH = "新材料里";

const wasClashing = (run: Run, id: string) =>
  run.input.previous.facts.some(f => f.id === id && f.confirmedByUser && f.status === "待确认" && f.reason?.startsWith(CLASH));

/** 上次整理以后才加的材料。这种材料和她确认过的说法不一样，要请她看，不能自动算旧的 */
const isNews = (run: Run, fact: Fact) =>
  !run.input.previous.facts.some(f => f.quotes.some(q => q.materialId === fact.quotes[0]!.materialId));

/** 用她确认过的说法换掉原来那条；已经并进她那条的原话不用再判断一遍 */
export function prepare(run: Run, candidates: Candidate[]): { groups: Entry[][]; settled: Fact[] } {
  const confirmed = run.input.previous.facts.filter(f => f.confirmedByUser && f.projectId === run.input.projectId);
  const alreadyIn = (c: Candidate) => confirmed.some(f => f.id === c.fact.id || f.quotes.some(q => q.materialId === c.fact.quotes[0]!.materialId && q.text === c.fact.quotes[0]!.text));

  const entries: Entry[] = [
    ...candidates.filter(c => !alreadyIn(c)),
    // 她标成"已过时"的，就是她说了不算，不再参加判断
    ...confirmed.filter(f => f.status !== "已过时").map((f): Entry => ({
      // 上次因为打架标成"待确认"的，这次先当有效再比一遍：那份新材料可能已经去掉了
      fact: wasClashing(run, f.id) ? { ...f, status: "有效", reason: null } : f,
      line: 0,
      follow: candidates.find(c => c.fact.id === f.id)?.follow ?? null,
    })),
  ];
  const byTime = (list: Entry[]) => [...list].sort((a, b) => compareTime(a.fact.time, b.fact.time) || a.line - b.line);
  const topics = Topic.options.map(t => entries.filter(e => e.fact.topic === t)).filter(list => list.length);
  return {
    // 同一个叫法的先排在一起再分批，免得同一件事被分到两批里
    groups: topics.flatMap(list => batches([...groupBy(byTime(list), e => e.fact.subject).values()].flat(), MOST_AT_ONCE)).map(byTime),
    settled: confirmed.filter(f => f.status === "已过时"),
  };
}

// ---------- 问模型：谁和谁说的是同一件事，现在听谁的 ----------

const short = (text: string) => (text.length > 120 ? `${text.slice(0, 120)}……` : text).replace(/\s+/g, " ");

const quotesOf = (f: Fact) => `原话：${f.quotes.slice(0, 2).map(q => `“${short(q.text)}”`).join(" ")}`;

function describeEntry({ fact }: Entry, i: number): string {
  const from = [showTime(fact.time), fact.who ?? "听不出是谁", ...(fact.confirmedByUser ? ["销售本人确认过"] : [])].join("｜");
  return `${i + 1}. [${from}] ${fact.subject}：${fact.statement}\n   ${quotesOf(fact)}`;
}

type Sorted = z.infer<typeof MERGE.schema>;

interface Verdict {
  entry: Entry;
  as: Sorted["groups"][number]["items"][number]["as"];
  /** "补充"自己的小标题 */
  name?: string | null;
  reason: string | null;
}

/** 一组里只能有一条"现在"。模型给了两条，只认最晚的，别的请使用者看 */
function onlyOneNow(verdicts: Verdict[]): Verdict[] {
  const latest = verdicts.findLast(v => v.as === "现在");
  return verdicts.map(v => (v.as === "现在" && v !== latest ? { ...v, as: "拿不准" } : v));
}

/**
 * 标着"现在"的那条听不出是谁说的，还不能算数：先听最晚的、听得出是谁说的那条。
 * 不能退回去听"和它一个意思"的老话：周一说两段都做，周五改成只做一段，路上又听人说两段都做，现在还是只做一段。
 */
function hearTheSure(verdicts: Verdict[]): Verdict[] {
  const now = verdicts.find(v => v.as === "现在");
  const latest = verdicts.findLast(v => isSure(v) && (v.as === "同样" || v.as === "旧说法"));
  if (!now || isSure(now) || !latest) return verdicts;
  const agrees = latest.as === "同样";
  return verdicts.map((v): Verdict => {
    if (v === latest) return { ...v, as: "现在", reason: null };
    if (v === now) return { ...v, as: agrees ? "同样" : "拿不准" };
    return agrees || v.as === "补充" || v.as === "拿不准" ? v : { ...v, as: "旧说法", reason: null };
  });
}

/** 拿这一类的名字当小标题的，不用它起的，各用各原来的名字。里面还有好几条"现在"，是把不相干的几件事堆在了一起，一条一组拆开 */
function splitHeap(group: Sorted["groups"][number]): Sorted["groups"] {
  if (!(Topic.options as string[]).includes(group.subject.trim())) return [group];
  if (group.items.filter(i => i.as === "现在").length < 2) return [{ ...group, subject: "" }];
  return group.items.map(item => ({ subject: "", items: [{ ...item, as: ["旧说法", "拿不准"].includes(item.as) ? "拿不准" : "现在" }] }));
}

/** 模型可能漏掉几条，或者同一条写了两次。每条只认第一次，漏掉的自己一组、标"待确认"，不能丢 */
function groupsFrom(entries: Entry[], answer: Sorted) {
  const left = new Map(entries.map((e, i) => [i + 1, e]));
  const groups = answer.groups.flatMap(splitHeap).map(g => ({
    subject: g.subject.trim(),
    // 编号是按时间排的，排回来才知道哪条最晚
    verdicts: hearTheSure(onlyOneNow(g.items.toSorted((a, b) => a.no - b.no).flatMap((item): Verdict[] => {
      const entry = left.get(item.no);
      left.delete(item.no);
      return entry ? [{ entry, as: item.as, name: item.name, reason: item.reason }] : [];
    }))),
  }));
  const missed = [...left.values()].map(entry => ({
    subject: entry.fact.subject,
    verdicts: [{ entry, as: entry.fact.confirmedByUser ? "现在" : "拿不准", reason: "还没和别的说法对上，请你看一下" } satisfies Verdict],
  }));
  return [...groups, ...missed].filter(g => g.verdicts.length);
}

/** 一组里两条都标"现在"，多半是把两件事放进了一组。请它改一次：直接标成"待确认"的话，要办的事就停在那儿了 */
async function askMerge(run: Run, entries: Entry[], roster: Roster): Promise<Sorted> {
  const list = entries.map(describeEntry).join("\n");
  const question = `# 这一类：${entries[0]!.fact.topic}\n${list}\n${roster.whoIsWho(list)}`;
  const answer = await askJson(run, MERGE, question);
  const crowded = answer.groups.map(g => ({ subject: g.subject, now: g.items.filter(i => i.as === "现在").map(i => i.no) })).filter(g => g.now.length > 1);
  if (!crowded.length) return answer;
  const wrong = crowded.map(g => `- “${g.subject}”这一组里，${g.now.join("、")} 都标了“现在”。只能留一条：别的说法和它是一个意思的标“同样”，还多说了内容的标“补充”，不是同一件事的另分一组。`).join("\n");
  return askJson(run, MERGE, `${question}\n\n# 你上一次分的\n${JSON.stringify(answer)}\n\n# 这几组要改，别的照旧，重新写一遍完整的\n${wrong}`);
}

export async function mergeGroup(run: Run, entries: Entry[], roster: Roster): Promise<Merged> {
  // 只有一条，没什么可比的，不用问
  const answer: Sorted = entries.length > 1 ? await askMerge(run, entries, roster) : { groups: [{ subject: entries[0]!.fact.subject, items: [{ no: 1, as: "现在", name: null, reason: null }] }] };
  const result: Merged = { facts: [], follow: {} };
  for (const group of groupsFrom(entries, answer)) settle(run, group.subject, group.verdicts, result);
  return result;
}

// ---------- 定下来：一件事最多一条"有效" ----------

const isSure = (v: Verdict) => v.entry.fact.status === "有效";
/** 这几条都是现在的说法，意思一样 */
const isNow = (v: Verdict) => v.as === "现在" || v.as === "同样";

/** 意思一样的几条里，留能告诉最多人的那条；听不出是谁说的，不能顶掉听得出的 */
function pickMain(verdicts: Verdict[]): Verdict | undefined {
  const sure = verdicts.filter(isSure);
  // 一样宽时，要"现在"那条，它说得最全
  const same = [...sure.filter(v => v.as === "现在"), ...sure.filter(v => v.as === "同样")];
  const widest = same.reduce<Verdict | undefined>((best, v) => (!best || v.entry.fact.audience.length > best.entry.fact.audience.length ? v : best), undefined);
  return widest ?? sure.filter(v => v.as === "旧说法").at(-1);
}

const doubt = (fact: Fact, reason: string | null): Fact => ({ ...fact, status: "待确认", reason: orElse(reason, "和另一条说法不一样，分不清听谁的，请你确认") });
const outdated = (fact: Fact, by: Fact, reason: string | null): Fact => ({ ...fact, status: "已过时", replacedBy: by.id, reason: orElse(reason, "后来有了新的说法") });

/** 并进来的原话会给能看这条记录的人看，所以只并他们本来就能看的 */
function absorb(main: Fact, same: Fact): Fact {
  const open = main.audience.every(name => same.audience.includes(name));
  const extra = open ? same.quotes.filter(q => !main.quotes.some(x => x.materialId === q.materialId && x.text === q.text)) : [];
  return { ...main, rule: main.rule || same.rule, quotes: [...main.quotes, ...extra] };
}

const wordsOf = (f: Fact) => [f.subject, f.statement, ...f.quotes.map(q => q.text)].join("\n");

const ASKING = /什么|怎么|多少|几|哪|谁|能不能|是不是|是否|有没有|还没/g;

/** 名字是看着整组起的，可能带出别的几条里才有的事，或者一个价。能看这一条的人不一定能看那几条，所以带出来了就用它自己原来的名字 */
function nameFor(main: Fact, name: string, others: Fact[]): string {
  const own = pairs(wordsOf(main));
  const hidden = pairs(others.filter(f => !main.audience.every(who => f.audience.includes(who))).map(wordsOf).join("\n"));
  // 问句里的字说不出什么事
  const tells = [...pairs(name.replace(ASKING, " "))].some(p => !own.has(p) && hidden.has(p)) || amounts(name).some(a => !isKnown(a, amountsIn([wordsOf(main)])));
  return tells ? main.subject : name;
}

/** "补充"的小标题是接着整组的名字起的。整组的名字换过了，它的开头也跟着换 */
function sideName(v: Verdict, group: string, now: string): string {
  const side = v.name?.trim() ?? "";
  return group && group !== now && side.startsWith(group) ? `${now}，${side.slice(group.length)}` : side;
}

/** 使用者确认过的那条说了算。她确认过两条时，以没在打架的那条为准 */
function pickConfirmed(run: Run, verdicts: Verdict[]): Verdict | undefined {
  const mine = verdicts.filter(v => v.entry.fact.confirmedByUser);
  return mine.find(v => !wasClashing(run, v.entry.fact.id)) ?? mine[0];
}

function settle(run: Run, subject: string, verdicts: Verdict[], result: Merged) {
  const confirmed = pickConfirmed(run, verdicts);
  const chosen = confirmed ?? pickMain(verdicts);
  const others = verdicts.filter(v => v !== chosen).map(v => v.entry.fact);
  const name = confirmed?.entry.fact.subject ?? (subject && chosen ? nameFor(chosen.entry.fact, subject, others) : subject || (chosen ?? verdicts[0]!).entry.fact.subject);
  let main = chosen && { ...chosen.entry.fact, subject: name };
  let follow = chosen?.entry.follow ?? null;
  // 多说了一件要去办的事，不能当成"同样"并掉：并掉就只剩下价钱，看不出答应了去报给谁
  const addsTask = (v: Verdict) => isNow(v) && v.entry.follow === "答应了要做" && chosen?.entry.follow !== "答应了要做";

  // 后说的，不能被先说的取代：模型有时会标反，把"那一页不用发了"标成旧说法。先都留着，后面再一条一条看原来那条还算不算
  const isLater = (v: Verdict) => v.as === "旧说法" && chosen && !confirmed && compareTime(v.entry.fact.time, chosen.entry.fact.time) > 0;

  for (const v of verdicts) {
    if (v === chosen) continue;
    // 说的是同一件事、又多说了几样：自己单独留一条，小标题说它多说的那一面
    if ((v.as === "补充" || addsTask(v) || isLater(v)) && isSure(v) && !v.entry.fact.confirmedByUser) {
      const own = v.entry.fact;
      const side = sideName(v, subject, name);
      result.facts.push(side ? { ...own, subject: nameFor(own, side, verdicts.filter(x => x !== v).map(x => x.entry.fact)) } : own);
      if (v.entry.follow) result.follow[v.entry.fact.id] = v.entry.follow;
      continue;
    }
    const fact = { ...v.entry.fact, subject: name };
    if (main && isNow(chosen!) && isNow(v) && !fact.confirmedByUser) {
      main = absorb(main, fact);
      follow ??= v.entry.follow;
    } else if (fact.confirmedByUser && !wasClashing(run, fact.id)) {
      result.facts.push(v.entry.fact);
    } else if (confirmed && main && clashes(run, fact, main)) {
      result.facts.push(doubt(fact, `和你确认过的说法不一样（“${confirmed.entry.fact.statement}”），请你看一下听哪个`));
      main = doubt(main, `${CLASH}有不同的说法：${fact.statement}（${fact.who ?? "听不出是谁"}，${showTime(fact.time)}），请你看一下听哪个`);
    } else result.facts.push(judgeOther(v, fact, main, Boolean(confirmed)));
  }
  if (!main) return;
  result.facts.push(main);
  if (follow) result.follow[main.id] = follow;
}

/** 她确认过的，旧材料盖不掉。新材料说法不同，或者上次就在打架、她还没定，都要请她看 */
function clashes(run: Run, fact: Fact, confirmed: Fact): boolean {
  const before = run.input.previous.facts.find(f => f.id === fact.id);
  return isNews(run, fact) || (before?.status === "待确认" && wasClashing(run, confirmed.id));
}

function judgeOther(v: Verdict, fact: Fact, main: Fact | undefined, byUser: boolean): Fact {
  if (byUser && main) return outdated(fact, main, fact.confirmedByUser ? "你后来确认了别的说法" : orElse(v.reason, "以你确认过的说法为准"));
  // 听不出是谁说的，可是比现在的说法晚：可能真有变化，要请她看，不能悄悄算成旧的
  const mayBeNews = main && fact.status === "待确认" && compareTime(fact.time, main.time) > 0;
  if (v.as === "旧说法" && main && !mayBeNews) return outdated(fact, main, v.reason);
  return doubt(fact, fact.reason ?? v.reason);
}

// ---------- 通看一遍：分类整理时看不到的问题 ----------

const describeFact = (f: Fact) =>
  `[${f.topic}] ${f.subject}：${f.statement}（${f.who ?? "听不出是谁"}，${showTime(f.time)}${f.confirmedByUser ? "，销售本人确认过" : ""}）`;
const numbered = (facts: Fact[]) => facts.map((f, i) => `${i + 1}. ${describeFact(f)}`).join("\n");

/** 编号只在问模型时有用，使用者看不到，写进原因里的要换成那条的名字 */
const withoutNumbers = (reason: string, facts: Fact[]) =>
  reason.replace(/第?\s*(\d+)\s*条/g, (raw, no) => (facts[Number(no) - 1] ? `“${facts[Number(no) - 1]!.subject}”` : raw));

const MOST_CHECKS = 30;
const MOST_CLUES = 8;
const LIKE_ENOUGH = 0.2;

interface Check {
  fact: Fact;
  kind: keyof typeof STILL_ASKS;
  /** 可能有答案的几条 */
  clues: Fact[];
}

/** 甲是不是说在乙后面。一份录音里的话时间都一样，就看谁排在后面 */
function saidAfter(run: Run, a: Fact, b: Fact): boolean {
  const order = compareTime(a.time, b.time);
  const [here, there] = [a.quotes[0]!, b.quotes[0]!];
  if (order || here.materialId !== there.materialId) return order > 0;
  const text = run.materials.find(m => m.id === here.materialId)?.text ?? "";
  return text.indexOf(here.text) > text.indexOf(there.text);
}

/**
 * 金额和没办完的事最容易过时，由代码点名，再找出可能有答案的几条：
 * 金额，看别处谁也提到这个数、现在要做几处、有没有说"上回那个数不算了"；没办完的事，看后来谁又说到了同一个人、同一样东西。
 */
function mustCheck(run: Run, all: Fact[], follow: Merged["follow"], roster: Roster): Check[] {
  const alive = all.filter(f => f.status === "有效");
  // 结论里不一定写着是谁说的，所以说话的人也算上
  const people = new Map(alive.map(f => [f, roster.mentionedIn(`${wordsOf(f)}\n${f.who ?? ""}`).filter(name => name !== OWNER)]));
  const prices = new Map(alive.map(f => [f, amounts(f.statement)]));
  // 自己就在问价的，要看的是有没有答案；别的带着价的，先看这个价还能不能用
  const isPrice = (f: Fact) => prices.get(f)!.length > 0 && !["没问清", "在等别人"].includes(follow[f.id] ?? "");
  const named = [...alive.filter(isPrice), ...alive.filter(f => !isPrice(f) && follow[f.id]).reverse()].slice(0, MOST_CHECKS);
  return named.map((fact): Check => {
    const like = similarTo(fact.statement);
    const shared = (f: Fact) => people.get(f)!.filter(name => people.get(fact)!.includes(name)).length;
    const samePrice = (f: Fact) => f.topic === "范围" || (f.topic === "价格" && !prices.get(f)!.length) || amounts(wordsOf(f)).some(a => isKnown(a, prices.get(fact)!));
    const isLater = (f: Fact) => compareTime(f.time, fact.time) > 0 && (shared(f) > 0 || like(f.statement) >= LIKE_ENOUGH);
    // 她当场问的，对方接着就答了。长录音切成几段读，问和答落在两段里，读的时候就当成没人答
    const isHerQuestion = fact.who === OWNER && ["没问清", "在等别人"].includes(follow[fact.id] ?? "");
    const answersHer = (f: Fact) => isHerQuestion && f.who !== null && f.who !== OWNER && saidAfter(run, f, fact) && (similarity(f.subject, fact.subject) >= 0.5 || like(f.statement) >= LIKE_ENOUGH);
    // 说到的人一样得越多，越可能是同一件事
    const clues = alive.filter(f => f !== fact && (isPrice(fact) ? samePrice(f) : isLater(f) || answersHer(f)))
      .map(f => ({ f, score: shared(f) + like(f.statement) })).sort((a, b) => b.score - a.score).slice(0, MOST_CLUES).map(c => c.f);
    // 问价的时候是只做一段，后来改成两段都做了：先看原来那样问还对不对
    const newScope = fact.topic === "价格" && follow[fact.id] === "没问清" ? alive.find(s => s.topic === "范围" && compareTime(s.time, fact.time) > 0
      && all.some(old => old.replacedBy === s.id && compareTime(old.time, fact.time) <= 0)) : undefined;
    if (newScope) return { fact, kind: "问价", clues: [newScope, ...clues.filter(c => c !== newScope)] };
    const kind = isPrice(fact) ? "金额" : follow[fact.id]!;
    // 在等的，要顺着时间看后来发生了什么。最像的排前面的话，那句"问到了"常常排在后头，就看漏了
    return { fact, kind, clues: kind === "在等别人" ? clues.sort((a, b) => compareTime(a.time, b.time)) : clues };
  }).filter(c => c.clues.length);
}

/** 哪条不能再当真了，因为哪条 */
interface Doubt {
  fact: Fact;
  because: Fact;
  as: "不能用" | "拿不准" | "重复";
  reason: string;
}

/** 单独问过的一条。没有 doubt 就是还算数，basis 是凭哪一条这么说的 */
interface Answer {
  check: Check;
  doubt?: Doubt;
  basis?: Fact;
}

/** 点名的一条一条单独问。放在一张单子里问过，前几条答了"没有"，后面就跟着全答"没有" */
async function askStill(run: Run, check: Check, roster: Roster): Promise<Answer> {
  const { fact, kind, clues } = check;
  // "问到了""算好了"这样的话，转述时常常丢了，光看转述认不出是回话，所以后来这几条带上原话
  const later = clues.map((f, i) => `${i + 1}. ${describeFact(f)}\n   ${quotesOf(f)}`).join("\n");
  const list = `# 这一条\n${describeFact(fact)}\n\n# 可能有关系的几条\n${later}`;
  const how: Ask<{ yes: boolean; because: number | null; reason: string }> = kind === "没问清" || kind === "已经问了" ? ANSWERED : STILL;
  const { yes, because, reason } = await askJson(run, how, `${list}\n${roster.whoIsWho(list)}\n\n# 要回答的\n${STILL_ASKS[kind]}`);
  const basis = clues[(because ?? 0) - 1];
  return { check, basis, ...(yes && basis && { doubt: { fact, because: basis, as: "不能用", reason: withoutNumbers(reason, clues) } }) };
}

/** 说"还在等清单"，凭的是便签上那句"还没收到"，可那句自己也过时了：把过时的拿掉，再问一次 */
async function askEach(run: Run, checks: Check[], roster: Roster): Promise<Doubt[]> {
  const first = await allOf(checks, c => askStill(run, c, roster));
  const gone = new Set(first.flatMap(a => (a.doubt ? [a.doubt.fact] : [])));
  const again = first.filter(a => !a.doubt && a.basis && gone.has(a.basis)).map(({ check }) => ({ ...check, clues: check.clues.filter(c => !gone.has(c)) })).filter(c => c.clues.length);
  return [...first, ...(await allOf(again, c => askStill(run, c, roster)))].flatMap(a => a.doubt ?? []);
}

/** 通看一遍，提出别的可能有问题的 */
async function askAll(run: Run, alive: Fact[], roster: Roster): Promise<Doubt[]> {
  const list = numbered(alive);
  const { problems } = await askJson(run, CROSS_CHECK, `${list}\n${roster.whoIsWho(list)}`);
  return problems.flatMap(p => {
    const [fact, because] = [alive[p.no - 1], alive[(p.because ?? 0) - 1]];
    return fact && because && fact !== because ? [{ fact, because, as: p.as, reason: withoutNumbers(p.reason, alive) }] : [];
  });
}

/** 通看提出来的，每一处单独核对过才算。在一张长单子里找毛病常常看走眼：用真模型跑了六次，提了 26 处，只有 5 处是对的 */
async function confirm(run: Run, doubt: Doubt, roster: Roster): Promise<Doubt[]> {
  const pair = `甲：${describeFact(doubt.fact)}\n乙：${describeFact(doubt.because)}`;
  const isRepeat = doubt.as === "重复";
  const { verdict } = await askJson(run, CONFIRM, `${pair}\n${roster.whoIsWho(pair)}\n\n# 要核对的\n${isRepeat ? "甲和乙是不是一个意思？" : "甲是不是不能再用了？"}`);
  return (isRepeat ? verdict === "一个意思" : verdict === "甲不能用了" || verdict === "对不上") ? [doubt] : [];
}

/** 沿着"被谁取代"往下找，不能绕回自己 */
function leadsTo(facts: Map<string, Fact>, from: string, target: string): boolean {
  for (let id: string | null | undefined = from, steps = 0; id && steps < 50; id = facts.get(id)?.replacedBy, steps++) if (id === target) return true;
  return false;
}

/** 上次判断过的：哪条，被哪条取代，为什么 */
interface PastVerdict {
  id: string;
  by: Fact;
  reason: string | null;
}

/** 去掉过材料的，上次的判断一条都不用，从头来 */
function pastVerdicts(run: Run): PastVerdict[] {
  const before = run.input.previous.facts.filter(f => f.projectId === run.input.projectId);
  const here = new Set(run.materials.map(m => m.id));
  if (before.some(f => f.quotes.some(q => !here.has(q.materialId)))) return [];
  const byId = new Map(before.map(f => [f.id, f]));
  return before.flatMap(({ id, status, replacedBy, reason }) => {
    const by = status === "已过时" && byId.get(replacedBy ?? "");
    return by ? [{ id, by, reason }] : [];
  });
}

/**
 * 只是多了几份材料时，上次判断过"谁取代谁"、两条又都还在的，照旧。
 * 不然每次重新分组，旧说法会自己活过来，页面上写着"恢复"，其实什么都没变。
 */
async function keepVerdicts(run: Run, all: Map<string, Fact>, follow: Merged["follow"], roster: Roster) {
  const facts = [...all.values()];
  // 照旧用了哪些判断，要存下来：去掉一份再恢复，材料和原来一模一样，就还用原来那些，结果才会一字不差
  const past = await run.once(`沿用的判断:${fingerprint(PROMPT_VERSION, run.input.projectId, facts)}`, async () => pastVerdicts(run));
  for (const { id, by: old, reason } of past) {
    const now = all.get(id);
    const by = sameAsBefore(facts, old);
    if (now?.status !== "有效" || now.confirmedByUser || !by || leadsTo(all, by.id, now.id)) continue;
    // 价还没问到的，每次都要重新看：这次加的材料里可能就有答案
    if (isPriceQuestion(now, follow) && stillNoPrice(facts, now, by, follow, roster)) continue;
    // 取代它的那条，她后来说了不算，那就要重新判断
    if (!(by.confirmedByUser && by.status === "已过时")) all.set(now.id, outdated(now, by, reason));
  }
}

/** 价还没定、要去问人的。她自己记的"怎么算还没定，要问某姐"，读的时候也会标成"答应了要做"，说的是一回事 */
const isPriceQuestion = (f: Fact, follow: Merged["follow"]) =>
  f.topic === "价格" && (follow[f.id] === "没问清" || (follow[f.id] === "答应了要做" && f.who === OWNER && f.audience.length > 0 && f.statement.includes("问")));

/** 问价的问题里点名要问的人。没点过名，就写"管价的同事" */
export const whomToAsk = (ask: Fact | undefined): string =>
  ask?.audience.find(name => ask.statement.includes(`问${name}`)) ?? ask?.audience.find(name => name !== ask.who) ?? PRICER;

/** 取代了一个问价的问题，可它自己也没给出新的数：做几处变了，或者只说了"价按两处重新算"。价还是得问 */
function stillNoPrice(facts: Fact[], ask: Fact, by: Fact, follow: Merged["follow"], roster: Roster): boolean {
  if (by.topic !== "价格") return by.topic === "范围";
  const before = amountsIn(facts.filter(f => f.topic === "价格" && compareTime(f.time, by.time) < 0).map(wordsOf));
  return amounts(wordsOf(by)).every(a => isKnown(a, before)) && (Boolean(follow[by.id]) || !(DONE.test(by.statement) || isReply(ask, by, roster)));
}

/** 价算好了、问到了，只是没写是多少 */
const DONE = /(?<!没有?|未|不)(?:(?:算|问|报|谈|给)(?:过|好|完|到)|定(?:了|好|下))/;

/** 要问的那个人回的话：他自己说的，或者别人转述的。"要重新问他"不算 */
const isReply = (ask: Fact, f: Fact, roster: Roster) =>
  f.who === whomToAsk(ask) || (roster.mentionedIn(wordsOf(f)).includes(whomToAsk(ask)) && !/问(?![了过到])/.test(f.statement));

/** 情况变了以后，原来要问的那个人已经给过价了 */
const hasAnswer = (facts: Fact[], ask: Fact, by: Fact, roster: Roster) => facts.some(f =>
  f.status === "有效" && f.topic === "价格" && amounts(wordsOf(f)).length > 0 && compareTime(f.time, by.time) > 0 && isReply(ask, f, roster));

/** 旧价为什么不能用，要照现在的情况说。当初写的是"现在只做一处"，后来又变成两处，还那样写就和别处对不上了 */
function explainOldPrices(facts: Fact[], requote: Record<string, string>): Fact[] {
  const byId = new Map(facts.map(f => [f.id, f]));
  const next = (f: Fact) => byId.get(f.replacedBy ?? "");
  return facts.map(f => {
    let now = next(f);
    if (f.topic !== "价格" || f.status !== "已过时" || now?.status !== "已过时" || !amounts(f.statement).length) return f;
    for (let steps = 0; now?.status === "已过时" && steps < facts.length; steps++) now = next(now);
    if (now?.status !== "有效") return f;
    const whom = requote[now.id] && whomToAsk(byId.get(requote[now.id]!));
    return { ...f, reason: `${now.statement.replace(/[。；，\s]+$/, "")}${whom && !now.statement.includes(`问${whom}`) ? `，要重新问${whom}` : ""}。` };
  });
}

/** 便签上记着一个问题，后来像是真拿去问了人、正在等他回。是不是同一个问题，还要单独问 */
function askedLater(alive: Fact[], follow: Merged["follow"]): Check[] {
  const hers = alive.filter(f => f.who === OWNER);
  return hers.filter(f => follow[f.id] === "没问清").flatMap(fact => {
    const like = similarTo(fact.quotes[0]!.text);
    const later = hers.find(f => follow[f.id] === "在等别人" && compareTime(f.time, fact.time) > 0 && like(f.quotes[0]!.text) >= LIKE_ENOUGH);
    return later ? [{ fact, kind: "已经问了" as const, clues: [later] }] : [];
  });
}

export async function crossCheck(run: Run, merged: Merged[], roster: Roster, answers: Replies = {}): Promise<Merged> {
  const replies = { ...answers };
  const all = new Map(merged.flatMap(m => m.facts).map(f => [f.id, f]));
  const follow: Record<string, Follow> = Object.assign({}, ...merged.map(m => m.follow));
  await keepVerdicts(run, all, follow, roster);
  const alive = [...all.values()].filter(f => f.status === "有效");
  // 问过了、他说回头答复的，等他那句答复就行，不用单独问；他那句已经并到别处去了，才接着问
  for (const f of alive) if (replies[f.id] && !all.has(replies[f.id]!)) follow[f.id] ??= "没问清";
  const checks = mustCheck(run, [...all.values()], follow, roster);
  const [named, spotted] = await both(askEach(run, checks, roster), alive.length > 1 ? askAll(run, alive, roster) : Promise.resolve([]));
  // 没办完的事已经单独问过了，以那次为准
  const claims = spotted.filter(d => d.as === "重复" || !follow[d.fact.id] || !checks.some(c => c.fact === d.fact)).slice(0, MOST_CHECKS);
  const [confirmed, waiting] = await both(allOf(claims, d => confirm(run, d, roster)), allOf(askedLater(alive, follow), c => askStill(run, c, roster)));
  const doubts = [...named, ...confirmed.flat()];
  for (const { doubt } of waiting) if (doubt) replies[doubt.fact.id] ??= doubt.because.id;

  const absorbedBy = new Map<string, string>();
  /** 甲并进乙、乙又并进丙，要一直找到丙 */
  const whereNow = (id: string) => {
    let now = id;
    for (let i = 0; absorbedBy.has(now) && i < absorbedBy.size; i++) now = absorbedBy.get(now)!;
    return now;
  };

  for (const p of doubts) {
    const fact = all.get(whereNow(p.fact.id));
    const because = all.get(whereNow(p.because.id));
    const { reason } = p;
    if (!fact || !because || fact.id === because.id || fact.status !== "有效") continue;
    if (fact.confirmedByUser) {
      if (isNews(run, because) || wasClashing(run, fact.id)) all.set(fact.id, doubt(fact, `${CLASH}说到：${because.statement}。${reason}，请你看一下还算不算`));
    } else if (p.as === "重复") {
      const [keep, drop] = fact.audience.length > because.audience.length && !because.confirmedByUser ? [fact, because] : [because, fact];
      if (keep.status !== "有效") continue;
      all.set(keep.id, absorb(keep, drop));
      all.delete(drop.id);
      absorbedBy.set(drop.id, keep.id);
      if (follow[drop.id]) follow[keep.id] ??= follow[drop.id]!;
    } else if ((fact.rule || follow[fact.id]) && !saidAfter(run, because, fact)) {
      // 规矩、还没做完的事、还没答案的问题，只有更晚的话才能取消。判断错一次，不该说的就说出去了，该问的就忘了问
      continue;
    } else if (p.as === "不能用") {
      if (!leadsTo(all, because.id, fact.id)) all.set(fact.id, outdated(fact, because, reason));
    } else all.set(fact.id, doubt(fact, reason));
  }
  // 他说"晚上回你"，后来真回了：问他的那一句也就有着落了
  for (const [id, replyId] of Object.entries(replies)) {
    const [asked, reply] = [all.get(whereNow(id)), all.get(whereNow(replyId))];
    const answer = reply?.status === "已过时" ? all.get(whereNow(reply.replacedBy ?? "")) : undefined;
    if (asked?.status === "有效" && !asked.confirmedByUser && answer && compareTime(answer.time, asked.time) > 0) all.set(asked.id, outdated(asked, answer, reply!.reason));
  }
  const facts = tidy([...all.values()], whereNow);
  const isOpen = (id: string) => facts.some(f => f.id === id && f.status === "有效");
  // 他的答复还没等到，跟着那句答复就行
  const asked = Object.fromEntries(Object.entries(replies).map(([id, reply]) => [id, whereNow(reply)]).filter(([id, reply]) => id !== reply && isOpen(id!) && isOpen(reply!)));
  // 做几处变了，原来那样问价就不对了；可价还是得问，跟到说了新情况的那条上
  const requote = Object.fromEntries(facts.flatMap(f => {
    const by = f.status === "已过时" && isPriceQuestion(f, follow) ? facts.find(x => x.id === f.replacedBy) : undefined;
    return by?.status === "有效" && stillNoPrice(facts, f, by, follow, roster) && !hasAnswer(facts, f, by, roster) ? [[by.id, f.id]] : [];
  }));
  for (const id of Object.keys(requote)) follow[id] ??= "没问清";
  return { facts: explainOldPrices(facts, requote), follow: Object.fromEntries(Object.entries(follow).filter(([id]) => isOpen(id) && !(id in asked))), asked, requote };
}

/** 收尾：取代它的那条被并掉了就改指新的；同一个叫法不能有两条"有效"；按类别和时间排好 */
function tidy(facts: Fact[], whereNow: (id: string) => string): Fact[] {
  const names = new Set<string>();
  const things = new Set(facts.filter(f => f.status === "有效" && f.topic !== "时间").map(f => f.subject));
  return facts
    .map(f => (f.replacedBy ? { ...f, replacedBy: whereNow(f.replacedBy) } : f))
    .sort((a, b) => Topic.options.indexOf(a.topic) - Topic.options.indexOf(b.topic) || compareTime(a.time, b.time))
    .map(f => {
      if (f.status !== "有效") return f;
      const name = f.topic === "时间" && things.has(f.subject) ? `${f.subject}的时间` : f.subject;
      // 还是重名的，写上是谁说的、哪天说的。只写个"（2）"，使用者看不出差在哪儿
      const options = [name, ...(f.who ? [`${name}（${f.who}说的）`] : []), `${name}（${showTime(f.time)}）`];
      let subject = options.find(x => !names.has(x));
      for (let n = 2; !subject || names.has(subject); n++) subject = `${options.at(-1)}${n}`;
      names.add(subject);
      return { ...f, subject };
    });
}
