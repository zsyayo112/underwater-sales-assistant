// 起草：每一份发给别人的内容单独写。写的模型只看得到收件人能看的，看不到的它不知道，也就漏不出去。
import type { Draft, Fact, Material, Person, Todo } from "../../shared/types";
import { calendar, dayOf, showTime } from "../dates";
import { canSee, openLookup } from "../lookup";
import { amounts, amountsIn, isKnown, talksPrice } from "../../shared/money";
import { OWNER, type Roster } from "../names";
import { WRITE } from "../prompts";
import { type CheckList, checkPaper, describe, fitTable, openCheck, type Paper, type Problem, removeLeaks } from "../rules";
import { askWithTools, foundSoFar, latestTime, type Run } from "../run";
import { similarTo, unique } from "../text";
import { openToolbox, type Toolbox } from "../tools";
import { COMPANY, isColleague, keptFrom, PRICER, setsOurPrice, shortName } from "./audience";
import { findAgain } from "./changes";
import type { Merged } from "./merge";
import { nameOf } from "./tables";
import { draftIdOf, type Plan, type WriteJob } from "./todo-edits";

/** 写稿之前已经整理好的东西 */
export interface Known {
  facts: Fact[];
  people: Person[];
  roster: Roster;
  /** 这个项目的材料 */
  materials: Material[];
  /** 列好的待办。归在一条里的记录，说的是同一件事 */
  todos: Todo[];
  /** 哪几条正等着去办 */
  follow: Merged["follow"];
}

/** 一份稿子的"任务单"：写的和挑错的都照它来，内容都是收件人可以看的 */
export interface Brief {
  job: WriteJob;
  readers: string[];
  known: Known;
  /** 带给模型的记录，最多 30 条 */
  facts: Fact[];
  /** 用得上、放不下的还有几条 */
  more: number;
  /** "照做，不要提"那一栏 */
  rules: string[];
  recipient: string;
  /** 这件事怎么叫，已经查过没有不该说的 */
  name: string;
  /** 看的都是自己公司的人 */
  inside: boolean;
  /** 看的就是公司里管价的人 */
  setsPrice: boolean;
  /** 这件事的依据、要点，他一样都不能知道。硬写只会写出一篇空话，或者拿别的事来凑，所以不写 */
  blind: boolean;
  /** 这次要办的事，一句话 */
  task: string;
  today: string;
  list: CheckList;
  /**
   * 查资料的工具，只查得到收件人能看的。重写几遍都用同一套：前面查到的还在，编号也不会乱。
   * 写成函数，是因为流程每走一步都会把这张任务单抄一份，抄出来的看不到后来又查到的。
   */
  box: () => Toolbox;
}

const MOST_FACTS = 30;
const MOST_LEFT_OUT = 3;
/** 说得出数、说得出哪天的旧说法，才会被顺手抄进去 */
const HAS_FIGURE = /\d|周[一二三四五六日天]|星期|[一二三四五六七八九十两]点/;
const CALENDAR_DAYS = 15;

// ---------- 由代码挑：给模型看什么 ----------

const best = <T>(items: T[], score: (item: T) => number, most: number): T[] =>
  items.map(item => ({ item, score: score(item) })).sort((a, b) => b.score - a.score).slice(0, most).map(x => x.item);

/** 先放这件事的依据，再放同一类的，再放说法相近的 */
function pickFacts(visible: Fact[], job: WriteJob): Fact[] {
  const focus = visible.filter(f => job.factIds.includes(f.id));
  const topics = new Set(focus.map(f => f.topic));
  const like = similarTo(`${job.what}${focus.map(f => f.statement).join("")}`);
  return best(visible, f => (focus.includes(f) ? 10 : 0) + (topics.has(f.topic) ? 1 : 0) + like(`${f.subject}${f.statement}`), MOST_FACTS);
}

/**
 * 别的待办正要去跟他说的事，有它自己的稿子。带进这一份里来，写出来就会两件事混着说。
 * 一页资料是要交出去的东西，别的没办完的事，不管去跟谁说，都不带。
 */
const isOtherMatter = (f: Fact, job: WriteJob, { follow, todos }: Known) =>
  Boolean(follow[f.id]) && !job.factIds.includes(f.id) && todos.some(t => t.factIds.includes(f.id) && (t.to === job.to || job.kind === "一页资料"));

/** 回同事的话，"他问了、还没答"这一条不带：答案就在别的记录里，写的、挑错的一看到它，却都当成"还不知道" */
const isHisQuestion = (f: Fact, job: WriteJob, { follow }: Known) => job.action === "发送" && follow[f.id] === "要回答" && f.who === job.to;

const NO_PRICE = "不要提到任何价钱、报价、预算、费用，也不要提还有别的报价";
/** 去问自己公司的人，不说客户要什么，他没法答 */
const onlyListed = (inside: boolean) => inside
  ? "只写下面记录里有的事，也不要说还有什么没告诉他。收件人是自己公司的同事，客户提了什么要求可以跟他说"
  : "只写下面记录里有的事，不要提别人的事，也不要说还有什么没告诉他";

/**
 * 不能做的事每次都带。有些规则本身就不能让收件人知道，例如"某样东西的价别给他"：
 * 原样交给写稿的模型，它就知道了有这么个价，所以换成笼统的说法。
 */
function pickRules(facts: Fact[], readers: string[], roster: Roster, inside: boolean, setsPrice: boolean): string[] {
  const listed = onlyListed(inside);
  const mayTalkPrice = setsPrice || facts.some(f => canSee(f, readers) && talksPrice(f.statement));
  const rules = facts.filter(f => f.rule && f.status === "有效").map(f => {
    if (canSee(f, readers)) return f.statement;
    const words = `${f.statement}\n${f.quotes.map(q => q.text).join("\n")}`;
    // 本来就要跟他谈价的，再说"价钱一个字都别提"，两边就打架了，挑错的模型会把问价那句也挑出来
    if (talksPrice(words)) return mayTalkPrice ? listed : NO_PRICE;
    return readers.some(name => keptFrom(words, name, roster)) ? listed : f.statement;
  });
  return unique([listed, ...(mayTalkPrice ? [] : [NO_PRICE]), ...rules]);
}

// ---------- 不能出现的公司名 ----------

const NO_COMPANY = /(公司|单位|厂家|厂商|品牌|抬头)[^，。]{0,6}(名|标志|logo|抬头)|(不|别|先别)[^，。]{0,6}(公司|单位|厂家|厂商|品牌)/i;
/** 材料里到处是"我们公司""贵公司"，所以只认写全了的 */
const FULL_COMPANY = /[一-龥]{2,16}?有限(?:责任)?公司/g;

function bannedNames(job: WriteJob, known: Known, product: string): string[] {
  const banned = job.kind === "一页资料" && known.facts.some(f => f.rule && f.status === "有效" && NO_COMPANY.test(`${f.statement}\n${f.quotes.map(q => q.text).join("\n")}`));
  if (!banned) return [];
  const own = known.people.filter(p => p.name === job.to).map(p => p.org ?? "");
  const orgs = [...known.people.map(p => p.org ?? ""), ...(product.match(COMPANY) ?? []), ...known.materials.flatMap(m => m.text.match(FULL_COMPANY) ?? [])];
  return unique(orgs.map(shortName).filter(n => n.length >= 2 && !own.some(o => o.includes(n))));
}

// ---------- 任务单 ----------

function introduce(name: string, { people, roster }: Known): string {
  const card = people.find(p => p.name === name);
  if (!card) return `${name}（不知道具体是哪一位，开头写“你好”，不要拿“${name}”当称呼）`;
  const about = [card.org, card.role].filter(Boolean).join("，");
  return `${name}${about ? `（${about}）` : ""}${howToCall(name, roster)}`;
}

function howToCall(name: string, roster: Roster): string {
  const calls = roster.callsOf(name).filter(c => c !== name);
  return calls.length ? `，平时叫他：${calls.join("、")}` : "";
}

/** 不知道是哪位同事的，多半也不知道她在跟哪个项目 */
function whichProject({ input }: Run, { to }: WriteJob): string {
  const name = to === PRICER && input.projects.find(p => p.id === input.projectId)?.name;
  return name ? `。要说清是哪个项目：${name}` : "";
}

export function openBrief(run: Run, job: WriteJob, known: Known): Brief {
  const readers = [job.to, ...(job.via ? [job.via] : [])];
  const visible = known.facts.filter(f => canSee(f, readers));
  const today = latestTime(known.materials);
  const around = { materials: known.materials, people: known.people, product: run.input.product, roster: known.roster };
  const inside = readers.every(name => isColleague(name, known.facts, around));
  const setsPrice = readers.every(name => setsOurPrice(name, known.facts, around));
  const list = openCheck({
    allowed: visible,
    hidden: known.facts.filter(f => !canSee(f, readers)),
    product: `${run.input.product}\n${job.attached ?? ""}`, table: job.table, today, due: job.due, sentAlong: job.attached !== null, setsPrice,
    bannedNames: bannedNames(job, known, run.input.product),
  });
  // 列待办的模型看得到全部记录，它起的名字、写的要点可能带着不该说的，查过没问题才能用
  const isOpen = (text: string) => !checkPaper({ title: text, body: "", sheet: null }, list).some(p => p.leak);
  const what = isOpen(job.what) ? job.what : "";
  const about = isOpen(job.about) ? job.about : "";
  const own = visible.filter(f => !isOtherMatter(f, job, known) && !(inside && isHisQuestion(f, job, known)));
  const facts = pickFacts(own, job);
  const box = openToolbox(openLookup({ facts: known.facts, materials: known.materials, product: run.input.product }, readers), today, facts);
  return {
    job, readers, known, today, list, inside, setsPrice, name: what || job.kind, box: () => box,
    blind: job.kind === "消息" && !about && !visible.some(f => job.factIds.includes(f.id)),
    task: `${job.action}“${what || "这件事"}”${about ? `：${about}` : ""}${whichProject(run, job)}${job.due ? `。销售要在 ${showTime(job.due)} 前发出` : ""}${job.attached ? `。和这条消息一起发出去的是：${job.attached}` : ""}`.replaceAll("。。", "。"),
    facts, more: own.length - facts.length,
    rules: pickRules(known.facts, readers, known.roster, inside, setsPrice),
    // 转交的人是哪家公司的不用告诉它，免得写进去
    recipient: `${introduce(job.to, known)}${job.via ? `\n由谁转交：${job.via}${howToCall(job.via, known.roster)}。他也会看到` : ""}`,
  };
}

export interface Written {
  paper: Paper;
  factIds: string[];
  /** 写的时候用工具查到的，前面几遍查到的也在里面。挑错的也要看，不然会把有依据的话当成编的 */
  found: string[];
}

/** 重写时要改的地方。说漏的那几句不能告诉它"漏了什么"，不然等于又告诉它一遍 */
const feedback = (p: Problem) => (p.leak ? `“${p.sentence}”：这句不能写，删掉，也不要换个说法再写` : p.sentence ? `“${p.sentence}”：${p.why}` : p.why);

/** 问价的消息，它常常只写一句"设备怎么报"，要哪种、几样、另外加什么都漏了，人家没法算。待办依据里写着的，点名要它说到 */
const mustSay = ({ job, facts, setsPrice }: Brief) => (job.kind === "消息" && job.action === "询问" && setsPrice
  ? facts.filter(f => job.factIds.includes(f.id) && !f.rule && f.topic !== "价格") : []);

/** 查资料查满了次数还没写出来，返回 null */
export async function writePaper(run: Run, brief: Brief, last?: { paper: Paper; problems: Problem[] }): Promise<Written | null> {
  const { job, known, facts, more, rules, recipient, task, today } = brief;
  const box = brief.box();
  const habits = run.input.habits.filter(h => !h.removed && (h.to === null || known.roster.nameOf(h.to) === job.to)).map(h => h.text);
  const must = mustSay(brief).map(f => box.show(f).split(".")[0]);
  const lines = (title: string, items: string[]) => (items.length ? `\n# ${title}\n${items.map(i => `- ${i}`).join("\n")}` : "");
  const user = [
    `销售本人：${OWNER}`,
    `收件人：${recipient}`,
    `要写的是：${job.kind}${job.table ? `，照着《${nameOf(job.table)}》做` : ""}`,
    `这次要办的事：${task}${must.length ? `。要报的是什么得说全，${must.join("、")} 里说的都要写到` : ""}`,
    lines("照做，不要提", rules),
    lines("销售的习惯，也照做", habits),
    `日历：${calendar(dayOf(today), CALENDAR_DAYS)}`,
    `\n# 可以用的记录（${more ? `只放了最相关的 ${facts.length} 条，还有 ${more} 条没放` : "已经全部在这里"}）\n${facts.map(f => box.show(f)).join("\n") || "一条都没有。只能照这次要办的事写，别的都不要写"}`,
    ...(job.table ? [`\n# 表格的列，照抄\n${job.table.columns.join("、")}\n原表里已经填了的：\n${job.table.rows.map(r => `- ${r.join("｜")}`).join("\n")}`] : []),
    ...(last ? [`\n# 你上一稿\n${JSON.stringify(last.paper)}`, lines("上一稿的问题，全部改掉后重新写一份完整的", last.problems.map(feedback)), foundSoFar(box)] : []),
    more ? "" : "\n写这一份用得上的都在上面了，不用查，现在就写。",
  ].filter(Boolean).join("\n");

  const reply = await askWithTools(run, WRITE, user, box);
  if (!reply) return null;
  const { title, body, sheet } = reply;
  // 这一页的标题就是表格的标题，最后由代码填上
  return { paper: { title, body, sheet: job.table && sheet ? { heading: "", ...sheet } : null }, factIds: unique(box.factsOf(reply.facts).map(f => f.id)), found: unique(box.found) };
}

// ---------- 收尾 ----------

const SAME_MATTER = 0.4;

/** 待办里归在一起的是一件事，旧说法和取代它的那条也是一件事；没归进去的，看小标题像不像 */
function matterOf(f: Fact, { facts, todos }: Known): string {
  let now = f;
  for (let next: Fact | undefined = f, i = 0; next && i < facts.length; next = facts.find(x => x.id === now.replacedBy), i++) now = next;
  const what = (t: Todo) => t.key.split("|")[0]!;
  const like = similarTo(now.subject);
  const todo = todos.find(t => t.factIds.includes(now.id)) ?? todos.find(t => like(what(t)) >= SAME_MATTER);
  return todo ? what(todo) : now.subject;
}

/**
 * 故意没写进去的，给使用者看。写稿的模型看不到这些，所以由代码来挑，只挑真有可能误写进去的：
 * 这件事自己的旧数、旧日子和还没定的；原话说了别给他的；发东西给外单位的，还有别的说得出数的价。一件事只留一条。
 */
function leftOut({ readers, known, job, inside }: Brief): Draft["leftOut"] {
  const seen = known.facts.filter(f => canSee(f, readers));
  const seenPrices = amountsIn(seen.map(f => f.statement));
  // 同一件事、同一个数，他已经看得到现在的说法，再说一遍"没写"反而看不懂
  const isSeen = (f: Fact) => seen.some(s => s.subject === f.subject) || (amounts(f.statement).length > 0 && amounts(f.statement).every(a => isKnown(a, seenPrices)));
  const mine = new Set(known.facts.filter(f => job.factIds.includes(f.id)).map(f => matterOf(f, known)));
  const score = (f: Fact) => {
    const kept = readers.some(name => keptFrom(f.quotes.map(q => q.text).join("\n"), name, known.roster));
    const old = f.status !== "有效" && (HAS_FIGURE.test(f.statement) || amounts(f.statement).length > 0);
    const price = !inside && job.action !== "询问" && amounts(f.statement).length > 0;
    return (kept ? 4 : 0) + (old && mine.has(matterOf(f, known)) ? 3 : 0) + (price ? 1 : 0);
  };
  const risky = known.facts.filter(f => !canSee(f, readers) && !isSeen(f)).map(f => ({ f, score: score(f) })).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
  const chosen: Fact[] = [];
  // 数目一样的，说的是同一笔钱
  const isSame = (a: Fact, b: Fact) => matterOf(a, known) === matterOf(b, known) || amounts(a.statement).some(x => isKnown(x, amounts(b.statement)));
  for (const { f } of risky) if (chosen.length < MOST_LEFT_OUT && !chosen.some(c => isSame(c, f))) chosen.push(f);
  return chosen.map(f => ({ what: f.subject, why: whyLeftOut(f) }));
}

function whyLeftOut({ status, audience }: Fact): string {
  if (status === "已过时") return "已经不算数";
  if (status === "待确认") return "还没定";
  if (!audience.length) return "没说过能告诉他";
  return `只能告诉${audience.length > 2 ? `${audience.slice(0, 2).join("、")}等 ${audience.length} 人` : audience.join("、")}`;
}

const NOTHING: Written = { paper: { title: "", body: "", sheet: null }, factIds: [], found: [] };

/** stuck：查满了次数还没写完。alone：没有第二个模型看过 */
export function finishDraft(run: Run, brief: Brief, { written = NOTHING, problems = [], stuck, alone }: { written?: Written; problems?: Problem[]; stuck?: boolean; alone?: boolean }): Draft {
  const { job } = brief;
  // 重写了两次还漏，就由代码把那几句拿掉
  const safe = problems.some(p => p.leak) ? removeLeaks(written.paper, brief.list) : written.paper;
  const reasons = [
    ...unique(problems.flatMap(p => describe([p]).map(why => (p.leak ? `${why}。这句已经替你拿掉` : why)))),
    ...(alone ? ["没请到另一个模型帮着再看一遍，你看过再发"] : []),
    ...(brief.blind ? ["这件事的记录，没有一条能告诉他，请你自己写一下"] : stuck ? ["这份没写完，剩下的请你来写"] : !safe.body.trim() && !safe.sheet ? [`${brief.facts.length ? "没有写出能用的内容" : "整理好的记录里，没有一条能告诉他"}，请你自己写一下`] : []),
  ];
  const title = safe.title || brief.name;
  const sheet = fitTable(safe.sheet, job.table);
  return {
    id: job.draftId, projectId: run.input.projectId, to: job.to, via: job.via, kind: job.kind,
    title, body: safe.body, sheet: sheet && { ...sheet, heading: title },
    factIds: written.factIds, leftOut: leftOut(brief), status: reasons.length ? "要林可看" : "可以用", problems: reasons, editedByUser: false,
  };
}

// ---------- 不重写的稿子 ----------

/** 她改过的稿子，和这次不用重新写的待办的稿子，都留着，一个字都不动，只用代码重新查一遍 */
export function keepDrafts(run: Run, plan: Plan, known: Known): Draft[] {
  return run.input.previous.drafts.filter(d => d.projectId === run.input.projectId).flatMap(d => {
    const todo = plan.todos.find(t => t.draftId === d.id || draftIdOf(run, t.key, d.to, d.kind) === d.id);
    if (!d.editedByUser && !(todo && plan.resting.includes(todo.key))) return [];
    // 办完的已经发出去了，不用再查。去掉的随时能恢复，恢复了就会照着发，所以要查
    if (todo?.state === "已解决") return [d];
    return [recheck(run, d, openBrief(run, plan.jobs.find(j => j.draftId === d.id) ?? jobOf(d, todo), known))];
  });
}

/** 这次没安排它，就照稿子自己写的收件人和表格，补一张任务单 */
const jobOf = (d: Draft, todo?: Todo): WriteJob => ({
  draftId: d.id, todoKey: todo?.key ?? "", what: d.title, about: "", action: "", to: d.to, via: d.via, kind: d.kind, due: todo?.due ?? null, factIds: d.factIds, attached: null,
  table: d.sheet && { title: d.sheet.heading, columns: d.sheet.columns, rows: d.sheet.rows },
});

const USED = "用到的";
const GONE = "已经没有了，依据的材料可能去掉或者改过，请你看一下还能不能这么写";

/** 只查两样：有没有收件人不该看到的，用到的记录还算不算数。她自己写上去的日期、格子，不用再问她有没有依据 */
function recheck(run: Run, draft: Draft, brief: Brief): Draft {
  // 她改过，就是看过上次的问题了；没改过的，上次的问题还在
  const before = draft.editedByUser ? [] : draft.problems.filter(p => !p.startsWith(USED));
  const leaks = describe(checkPaper(draft, brief.list).filter(p => p.leak));
  const problems = unique([...before, ...leaks, ...draft.factIds.flatMap(id => troubleWith(run, draft, brief, id))]);
  return {
    ...draft, problems, status: problems.length ? "要林可看" : "可以用", leftOut: leftOut(brief),
    // 找不到的编号留着，下次整理还能接着提醒；材料恢复以后，提醒会自己消失
    factIds: unique(draft.factIds.map(id => findAgain(run, brief.known.facts, id)?.id ?? id)),
  };
}

function troubleWith(run: Run, draft: Draft, brief: Brief, id: string): string[] {
  const now = findAgain(run, brief.known.facts, id);
  if (!now) {
    const old = run.input.previous.facts.find(f => f.id === id);
    if (old) return [`${USED}“${old.subject}”${GONE}`];
    // 上上次就没有了，叫什么已经查不到，沿用上次的提醒
    const said = draft.problems.filter(p => p.endsWith(GONE));
    return said.length ? said : [`${USED}一条记录${GONE}`];
  }
  if (now.status !== "有效") return [`${USED}“${now.subject}”已经变了：${now.reason ?? "请你看一下"}`];
  return canSee(now, brief.readers) ? [] : [`${USED}“${now.subject}”现在不能告诉他，请你看一下`];
}

/** 一页资料写明和哪条消息一起发：同一条待办里写给他的那条；有人转交的，是写给转交那位的。那条消息没有了就不写 */
function withMessage(run: Run, page: Draft, todos: Todo[], all: Draft[]): Draft {
  if (page.kind !== "一页资料") return page;
  const { sendWith: before, ...rest } = page;
  const key = todos.find(t => draftIdOf(run, t.key, page.to, page.kind) === page.id)?.key;
  const id = key ? draftIdOf(run, key, page.via ?? page.to, "消息") : before;
  return id && all.some(d => d.id === id) ? { ...rest, sendWith: id } : rest;
}

/** 把稿子接到对应的待办上，按待办的先后排好 */
export function linkDrafts(run: Run, plan: Plan, all: Draft[]): { todos: Todo[]; drafts: Draft[] } {
  const place = (d: Draft) => plan.jobs.findIndex(j => j.draftId === d.id);
  const drafts = [...all.filter(d => place(d) >= 0).sort((a, b) => place(a) - place(b)), ...all.filter(d => place(d) < 0)].map(d => withMessage(run, d, plan.todos, all));
  const draftFor = (todo: Todo) => {
    const mine = plan.jobs.filter(j => j.todoKey === todo.key && drafts.some(d => d.id === j.draftId));
    const own = mine.find(j => j.to === todo.to) ?? mine[0];
    return own?.draftId ?? (drafts.some(d => d.id === todo.draftId) ? todo.draftId : null);
  };
  return { todos: plan.todos.map(t => ({ ...t, draftId: draftFor(t) })), drafts };
}
