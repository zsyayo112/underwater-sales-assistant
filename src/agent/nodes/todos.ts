// 列待办：接下来要做什么、给谁、什么时候。由一个能查资料的 agent 来列，代码再核对，最后接上使用者自己的改动。
import type { z } from "zod";
import type { Draft, Fact, Material, Todo } from "../../shared/types";
import { calendar, compareTime, dayOf, fixWeekdays, isTime, showTime, tidyTime, weekday, wrongWeekdays } from "../dates";
import { openLookup } from "../lookup";
import { type Amount, amounts, amountsIn, isKnown, talksPrice } from "../../shared/money";
import { isCall, OWNER, type Roster } from "../names";
import { type Follow, TODOS } from "../prompts";
import type { Table } from "../rules";
import { askWithTools, latestTime, type Run } from "../run";
import { fingerprint, sentences, similarity, unique } from "../text";
import { openToolbox, type Toolbox, type ToolName } from "../tools";
import { PRICER, teamAt } from "./audience";
import { findAgain } from "./changes";
import { type Merged, whomToAsk } from "./merge";
import { type Look, lookAgain } from "./recheck";
import { isLabel } from "./speakers";
import { nameOf, newNameOf, readTable } from "./tables";

type Answer = z.infer<typeof TODOS.schema>;
type Matter = Answer["matters"][number];
/** 模型列的一条待办，加上它说的是哪件事 */
type RawTodo = Matter["todos"][number] & { what: string; matter: number; /** 几件事合成一条的，还有哪几件 */ also?: number[] };

/** 要写的一份内容 */
export interface WriteJob {
  draftId: string;
  todoKey: string;
  what: string;
  /** 这份稿子要说什么，一句话 */
  about: string;
  action: string;
  to: string;
  via: string | null;
  kind: Draft["kind"];
  table: Table | null;
  /** 和这条消息一起发出去的是什么 */
  attached: string | null;
  due: string | null;
  /** 这件事依据的记录，写的时候排在最前面 */
  factIds: string[];
}

export interface Plan {
  headline: string;
  todos: Todo[];
  jobs: WriteJob[];
  /** 这次不用重新写的待办，写的是 key：去掉的、办完的，和模型没再列、但她改过的 */
  resting: string[];
}

// ---------- 问模型 ----------

const MOST_FACTS = 150;
const MOST_OLD = 30;
/** 一条待办最多写几条依据。请它写一到六条，它有时把几十条全写上，要紧的反而看不见了 */
const MOST_BASIS = 12;
const LONGEST_PRODUCT = 3000;

const section = (title: string, lines: string[]) => (lines.length ? `\n# ${title}\n${lines.join("\n")}` : "");

/** 放进提示词的记录。要跟进的排最前面，太多了就只放一部分 */
function pickFacts({ facts, follow }: Merged) {
  const of = (status: Fact["status"]) => facts.filter(f => f.status === status);
  const now = of("有效").sort((a, b) => Number(b.id in follow) - Number(a.id in follow));
  const picked = { now: now.slice(0, MOST_FACTS), rules: now.slice(MOST_FACTS).filter(f => f.rule), unsure: of("待确认").slice(0, MOST_OLD), old: of("已过时").slice(0, MOST_OLD) };
  return { ...picked, all: Object.values(picked).flat().length === facts.length };
}

function describeAll({ now, rules, unsure, old }: ReturnType<typeof pickFacts>, { facts, follow, asked = {}, requote = {} }: Merged, box: Toolbox): string {
  const numberOf = (id: string) => noOf(facts.find(f => f.id === id)!, box);
  /** 写在一条记录后面的几句提醒，都是它自己看记录常常看漏的 */
  const notesOn = (f: Fact) => [
    follow[f.id] && `要跟进：${follow[f.id]}${follow[f.id] === "要回答" && f.who ? `，是${f.who}在问我们` : ""}`,
    // 不说的话，它常常就去"发"一个还没有的价
    follow[f.id] === "答应了要做" && talksPrice(f.statement) && !amounts(wordsOf(f)).length && "这条没写是多少钱",
    requote[f.id] && `还没照这个问过价，原来问的是 ${numberOf(requote[f.id]!)}，要重新去问${whomToAsk(facts.find(x => x.id === requote[f.id]))}`,
    asked[f.id] && `已经问过了，正在等 ${numberOf(asked[f.id]!)} 的答复，不要再问`,
    !follow[f.id] && heHasIt(f) && "他只说了有，还没给过来，要用就得先跟他要",
    // 不说的话，记录里一句"某某那边你别直接发"，它反而会列成报给某某
    f.status === "有效" && f.topic === "价格" && amounts(f.statement).length && f.audience.length && `这个数只能告诉${f.audience.join("、")}`,
  ].filter(Boolean);
  const line = (f: Fact) => `${box.show(f)}${notesOn(f).length ? `【${notesOn(f).join("，")}】` : ""}`;
  return [
    section("要跟进的", now.filter(f => follow[f.id]).map(line)),
    section("现在的情况", now.filter(f => !follow[f.id] && !f.rule).map(line)),
    section("要守的规矩", [...now.filter(f => !follow[f.id] && f.rule), ...rules].map(line)),
    section("还没确认，不能当真", unsure.map(line)),
    section("不能再用的说法", old.map(line)),
  ].join("\n");
}

/** 这条记录写给模型看时的编号，例如 R3 */
const noOf = (f: Fact, box: Toolbox): string => box.show(f).split(".")[0]!;

/** 她问还有没有，他答"有的"：东西还在他那儿 */
const heHasIt = ({ who, quotes }: Fact) => who === OWNER && quotes.some((q, i) => /^[^，。,]{0,6}有(?:的|啊|呢|呀|$|[，。,])/.test(q.text) && /有[^。？?]{0,12}(?:吗|么|没)/.test(quotes[i - 1]?.text ?? ""));

interface GivenTable {
  label: string;
  table: Table;
}

export async function planTodos(run: Run, materials: Material[], merged: Merged, roster: Roster): Promise<Plan> {
  const mine = materials.filter(m => m.projectId === run.input.projectId);
  const { facts } = merged;
  if (!facts.length) return { ...keepEdits(run, [], [], { tables: [], facts, roster }), headline: "这个项目还没有能用的内容，先加一份材料。" };

  const today = latestTime(mine);
  const { product } = run.input;
  const given = pickFacts(merged);
  // 放得下的都直接写进去，放不下的才给工具查。给了工具它总要再核对几遍，每一遍多等几秒，查到的还是上面那些
  const tools: ToolName[] = [...(given.all ? [] : ["find_facts" as const]), ...(product.length <= LONGEST_PRODUCT ? [] : ["find_product" as const])];
  const box = openToolbox(openLookup({ facts, materials: mine, product }, [OWNER]), today, facts, tools);
  const tables = mine.map(readTable).filter(t => t !== null).map((table, i): GivenTable => ({ label: `B${i + 1}`, table }));
  const known = describeAll(given, merged, box);
  const question = [
    `销售本人：${OWNER}`,
    `最近一份材料的时间：${showTime(today)}`,
    `日历：${calendar(dayOf(today), 15)}`,
    known,
    section("给了表格的材料", tables.map(t => `${t.label}.《${t.table.title}》的列：${t.table.columns.join("、")}${isForm(t.table) ? "\n   大半还空着：是给我们照着填了交出去的，空格由我们填，不用等谁来补" : ""}`)),
    roster.whoIsWho(facts.map(f => f.statement).join("\n")),
    tools.includes("find_product") ? "\n# 公司和产品资料\n太长了没有放进来，要看就用 find_product 查。" : section("公司和产品资料", [product]),
    ...(given.all ? [] : ["\n# 没放进来的记录\n记录太多，上面只放了一部分。确实缺哪件事，用 find_facts 查一次，查不到就当没有。"]),
  ].join("\n");

  const { headline, raws } = await listTodos(run, question, box, { merged, tables, today, roster, known });
  const todos = waitTogether(withoutLoops(linkAfter(raws, sameKeyOnce(raws.map(raw => toTodo(run, raw, box, roster))))));
  return { headline, ...keepEdits(run, todos, raws.map(r => r.write), { tables, facts, roster }) };
}

/** 核对模型列的待办时用得到的 */
interface Basis {
  merged: Merged;
  tables: GivenTable[];
  today: string;
  roster: Roster;
  /** 给它看的全部记录，带编号 */
  known: string;
}

/** 请模型列一遍，代码核对；有问题就带着原因请它重列一遍。还漏的由代码补上，还写错的由代码改掉 */
async function listTodos(run: Run, question: string, box: Toolbox, basis: Basis): Promise<{ headline: string; raws: RawTodo[] }> {
  const { merged, today } = basis;
  const list = async (user: string) => {
    const a = await askWithTools(run, TODOS, user, box);
    return a && { ...a, matters: a.matters.map(m => ({ ...m, todos: dropAsked(m.todos, merged, box) })) };
  };
  let answer = await list(question);
  let listed = todosIn(answer?.matters ?? []);
  const lookAt = (todos: RawTodo[]) => lookAgain(run, todos.filter(t => !fetches(t, box)), basis.known, box).then(found => dropCircular(found, basis, box));
  let looks = await lookAt(listed);
  const problems = answer ? [...checkAnswer(answer, basis, box), ...[...looks].map(([t, look]) => describeLook(t, look))] : [];
  if (problems.length) {
    run.note("起草", `列出来的待办有 ${problems.length} 处不对，请它改好重列：${problems.join("；")}`);
    const again = `${question}\n\n# 你上一次列的\n${JSON.stringify(answer)}\n\n# 上一次的问题，请改好后重新列一遍完整的\n${problems.map(p => `- ${p}`).join("\n")}`;
    const better = await list(again);
    if (better) {
      answer = better;
      listed = todosIn(better.matters);
      looks = await lookAt(listed);
    }
  }
  if (!answer) run.note("起草", "列待办时查资料查满了 10 次还没列完，这次由程序直接按记录列");
  const { matters, headline } = answer ?? { matters: [], headline: "" };
  for (const m of matters.filter(isDropped)) run.note("起草", `没有列成待办：${m.what}。${m.skip}`);

  const again = notAskedAgain(matters, merged, box, basis.roster);
  const missed = uncovered(matters, merged, box).filter(f => !again.some(a => a.fact === f));
  const added = [...missed.map(f => fallbackTodo(f, merged.follow[f.id], box, basis.roster)), ...again.map(a => askAgain(a, box))];
  const settled = askOurs(settle(listed, looks, basis.roster), merged, box, basis.roster)
    .flatMap(t => askFirst(t, listed, merged, box)).map(t => keepPromise(bringAnswers(t, merged, box), merged, box));
  const all = [...onlyOnce(settled, box, basis.roster), ...added.map((t, i) => ({ ...t, matter: matters.length + i }))];
  const known = knownAmounts(merged, box);
  const fix = (text: string) => fixText(text, known, today);
  return {
    headline: fix(headline) || (all.length ? `有 ${all.length} 件事要跟进。先后没排好，请你看一下。` : "现在没有要跟进的事。"),
    raws: askTogether(run, box, basis.roster, all.map(t => {
      const what = t.what.replaceAll("|", "").trim() || "这件事";
      const asker = turnedAround(t, merged, box, basis.roster);
      if (asker) return { ...t, action: "发送" as const, to: asker.who, state: "要做" as const, waitingFor: null, what, title: `回${asker.who}：${asker.subject}`, why: fix(t.why), write: [{ ...messageTo(asker.who!), about: answering(asker) }] };
      // 没有价就不能发，要什么还没定也不用急着问价，等有了再说。不然会替她写出一条"价格发你了"
      const early = askedTooEarly(t, merged, box);
      const held = early ? { state: "在等" as const, waitingFor: early.who } : noPriceYet(t, box) ? { state: "在等" as const, waitingFor: priceFrom(t, merged, box) } : {};
      const question = repliesTo(t, merged, box, basis.roster);
      return { ...t, ...held, what, title: fix(t.title) || `${t.action}：${what}`, why: fix(t.why), ...(question && { write: t.write.map(w => (w.kind === "消息" ? { ...w, about: answering(question) } : w)) }) };
    })),
  };
}

/**
 * 要问同一个部门的几个小问题，合成一条消息一起问，不然她要给同一个人连发好几条。问价的各问各的。
 * 她去掉过、改过的那条，还是原来那几个问题，新问题不并进去：不然去掉了旧的，新的也跟着看不见。
 */
function askTogether(run: Run, box: Toolbox, roster: Roster, raws: RawTodo[]): RawTodo[] {
  const hers = run.input.previous.todos.filter(t => t.removed || t.editedByUser);
  const groupOf = (t: RawTodo): string => {
    const to = person(t.to, roster) ?? askedIn(t, roster);
    if (t.action !== "询问" || t.state !== "要做" || t.after.length || talksPrice(`${t.what}${t.title}`) || !to || teamAt(to) !== to) return "";
    const ids = box.factsOf(t.facts).map(f => f.id);
    return `${to}|${hers.find(old => old.to === to && old.factIds.some(id => ids.includes(id)))?.key ?? ""}`;
  };
  const groups = Map.groupBy(raws, groupOf);
  return raws.flatMap(t => {
    const group = groups.get(groupOf(t))!;
    if (!groupOf(t) || group.length < 2) return [t];
    if (group[0] !== t) return [];
    const to = groupOf(t).split("|")[0]!;
    const questions = group.map((q, i) => `${i + 1}. ${q.write.find(w => w.about.trim())?.about.trim() || q.title}`);
    return [{
      ...t, to, what: `要问${to}的几个问题`, title: `问${to} ${group.length} 个问题`, why: unique(group.map(q => q.what)).join("、"),
      due: group.map(q => q.due).filter(due => due !== null && isTime(due)).sort(compareTime)[0] ?? null, facts: unique(group.flatMap(q => q.facts)), also: group.map(q => q.matter),
      write: [{ ...messageTo(to), about: `一条消息一起问，一行一件，说的是同一件的合成一行：${questions.join("；")}` }],
    }];
  });
}

/** 一条待办没写依据，就用这件事的依据 */
const todosIn = (matters: Matter[]): RawTodo[] => matters.flatMap((m, matter) => tidyMatter(m).map(t => ({ ...t, what: m.what, matter, facts: t.facts.length ? t.facts : m.from })));

/** 再看一眼时看出来的毛病，写给它改 */
function describeLook(t: RawTodo, { kind, labels, now, whom }: Look): string {
  const basis = `${now}（看 ${labels.join("、")}）`;
  if (kind === "问") return `“${t.title}”不用问了，记录里已经有答案：${basis}。去掉这一条；有人在等这个答案的，写一条“发送”告诉他，“要做”，这几条的编号也写进 facts，about 里把答案说清`;
  const first = whom.length ? `先去跟${whom.join("、")}要、去问` : "先去要、去问，该找谁看记录，要的是价就问自己公司里管价的人";
  const then = t.due ? "这一条答应了时间，还是“要做”，about 里写清有了什么、还在等什么，不要说成已经发了" : "这一条改成“在等”";
  return `“${t.title}”还发不出去：${basis}。${first}，没有列这样的待办就加一条，已经问过、在等他回的不用再问；${then}`;
}

/** 提醒过一次还是没改的，由代码改：有了答案的不再去问，等着它的就能动手了；还发不出去、又没答应哪天给的，先等着 */
function settle(listed: RawTodo[], looks: Map<RawTodo, Look>, roster: Roster): RawTodo[] {
  const answered = listed.filter(t => looks.get(t)?.kind === "问");
  return listed.filter(t => !answered.includes(t)).map((t): RawTodo => {
    const asked = answered.find(a => a.matter === t.matter && t.state === "在等" && person(t.waitingFor, roster) === person(a.to, roster));
    if (asked) return { ...t, state: "要做", waitingFor: null, facts: unique([...t.facts, ...looks.get(asked)!.labels]) };
    const holder = t.due ? undefined : looks.get(t)?.whom[0];
    return holder ? { ...t, state: "在等", waitingFor: holder } : t;
  });
}

/** 他在问我们，还说要等他先给答案，就转圈了：这样的不算 */
function dropCircular(looks: Map<RawTodo, Look>, { merged, roster }: Basis, box: Toolbox): Map<RawTodo, Look> {
  const useful = [...looks].flatMap(([t, look]): [RawTodo, Look][] => {
    const asker = repliesTo(t, merged, box, roster)?.who;
    const whom = look.whom.filter(name => !asker || (person(name, roster) ?? name) !== asker);
    return look.whom.length && !whom.length ? [] : [[t, { ...look, whom }]];
  });
  return new Map(useful);
}

/** 价是他跟我们要的，却去问他多少钱：改成问自己公司里管价的人，后面在等他给价的，也改成等这个人 */
function askOurs(listed: RawTodo[], merged: Merged, box: Toolbox, roster: Roster): RawTodo[] {
  const wrong = listed.flatMap(t => {
    const price = askedBuyer(t, merged, box, roster);
    return price ? [{ t, price }] : [];
  });
  return listed.map((t): RawTodo => {
    const price = wrong.find(w => w.t === t)?.price;
    if (price) return { ...t, to: PRICER, title: `问${PRICER}：${price.subject}`, why: `${price.who}要这个价，记录里还没有。`, write: [{ ...messageTo(PRICER), about: `问清楚了好报给${price.who}：${price.statement}` }] };
    const waits = t.state === "在等" && t.action !== "等回复" && wrong.some(w => w.t.matter === t.matter && w.price.who === person(t.waitingFor, roster));
    return waits ? { ...t, waitingFor: PRICER } : t;
  });
}

/** 同事来问客户那边的事，提醒过还是没找答案：把客户说过的几条都给他，写的时候自己挑 */
function bringAnswers(t: RawTodo, merged: Merged, box: Toolbox): RawTodo {
  const question = unanswered(t, merged, box);
  return question ? { ...t, facts: [...t.facts, ...customerSaid(question.who, merged).map(f => noOf(f, box))] } : t;
}

/** 提醒过还是没有答案就要回他的。钱上的事，先问管价的同事，问到了再回 */
function askFirst(t: RawTodo, listed: RawTodo[], merged: Merged, box: Toolbox): RawTodo[] {
  const question = unanswered(t, merged, box);
  if (question?.topic !== "价格") return [t];
  const asked = listed.find(x => x !== t && x.matter === t.matter && ["询问", "等回复"].includes(x.action));
  const ask: RawTodo = {
    ...t, action: "询问", to: PRICER, title: `问${PRICER}：${question.subject}`, due: null, dueText: null, facts: [noOf(question, box)],
    why: `${question.who}在问，记录里还没有答案。`, write: [{ ...messageTo(PRICER), about: `问清楚了好回他：${question.statement}` }],
  };
  return [...(asked ? [] : [ask]), { ...t, state: "在等", waitingFor: asked ? asked.waitingFor ?? asked.to : PRICER }];
}

/** 答应了哪天给个信儿的，到点就得回，哪怕只是说还在问：光等着，到时候就误事了。要给的是价、价还没有的除外，没有数，回了也没用 */
function keepPromise(t: RawTodo, { follow }: Merged, box: Toolbox): RawTodo {
  const promised = box.factsOf(t.facts).find(f => f.who === OWNER && follow[f.id] === "答应了要做");
  if (t.action !== "发送" || t.state !== "在等" || !t.due || !t.to || !promised || isPrice(t.title)) return t;
  return { ...t, state: "要做", waitingFor: null, write: [{ ...messageTo(t.to), about: `先给他回个信：${promised.statement.replace(/。$/, "")}。有了的说有了，还没有答案的照实说还在问谁，不要写成已经发了` }] };
}

/** 问过了、正等他答复的，不再问他一遍 */
function dropAsked(todos: Matter["todos"], { asked = {} }: Merged, box: Toolbox): Matter["todos"] {
  const waiting = (to: string | null) => todos.some(t => t.action === "等回复" && t.to === to);
  return todos.filter(t => !(t.action === "询问" && waiting(t.to) && box.factsOf(t.facts).some(f => f.id in asked)));
}

/** 写着"准备"，又写了一份要给谁的，要做的其实就是发给他。不改的话，页面上看不出这件事是对谁做的 */
function asSend(t: Matter["todos"][number], what: string): Matter["todos"][number] {
  const write = t.write.find(w => w.kind === "消息") ?? t.write[0];
  const to = t.to ?? write?.via ?? write?.to;
  return t.action === "准备" && to && write ? { ...t, action: "发送", to, title: t.title.includes(to) ? t.title : `发${what}给${to}` } : t;
}

/** 要做的那条"发送"。东西正在准备、又答应了哪天给、也没有在等谁回话的，写成了"在等"也算 */
function findSend(todos: Matter["todos"]) {
  const has = (action: string) => todos.some(t => t.action === action);
  return todos.find(t => t.action === "发送" && (t.state === "要做" || (t.due && has("准备") && !has("等回复"))));
}

/** 做好了再发是一条，另外列的"准备"并进"发送"，连同它要写的内容和依据；还没去问，也谈不上"等回复" */
function tidyMatter({ what, todos }: Matter): Matter["todos"] {
  const send = findSend(todos);
  const prepare = send ? todos.filter(t => t.action === "准备") : [];
  const asking = (to: string | null) => todos.some(t => t.action === "询问" && t.state === "要做" && t.to === to);
  return todos.filter(t => !prepare.includes(t) && !(t.action === "等回复" && asking(t.to)))
    .map(t => (t === send ? { ...t, state: "要做" as const, write: [...t.write, ...prepare.flatMap(p => p.write)], facts: unique([...t.facts, ...prepare.flatMap(p => p.facts)]) } : asSend(t, what)));
}

/** 两件事里写了几乎一样的一条，只留前面那条，依据并过去。都在等他回话、一条的依据另一条里全有的，也是一回事，留依据多的 */
function onlyOnce(raws: RawTodo[], box: Toolbox, roster: Roster): RawTodo[] {
  const who = (t: RawTodo) => person(t.to, roster) ?? person(t.waitingFor, roster) ?? t.to;
  const basis = (t: RawTodo) => new Set(box.factsOf(t.facts).map(f => f.id));
  const partOf = (a: RawTodo, b: RawTodo) => a.action === "等回复" && basis(a).size > 0 && basis(a).size < basis(b).size && basis(a).isSubsetOf(basis(b));
  const kept: RawTodo[] = [];
  for (const raw of raws) {
    const i = kept.findIndex(k => k.action === raw.action && who(k) === who(raw) && (similarity(k.title, raw.title) >= 0.8 || partOf(raw, k) || partOf(k, raw)));
    if (i < 0) kept.push(raw);
    else {
      const [keep, drop] = partOf(kept[i]!, raw) ? [raw, kept[i]!] : [kept[i]!, raw];
      kept[i] = { ...keep, facts: unique([...keep.facts, ...drop.facts]), also: unique([...(keep.also ?? []), ...(drop.also ?? []), drop.matter]) };
    }
  }
  return kept;
}

// ---------- 核对模型列的 ----------

/** 模型说这件事不用做，也写了原因 */
const isDropped = (m: Matter) => !m.todos.length && Boolean(m.skip?.trim());

/** 标着"要跟进"、却没有交代的记录：没有列成待办，也没说为什么不用做。归在一起的几条说的是一件事，列了就都有交代了 */
function uncovered(matters: Matter[], { facts, follow }: Merged, box: Toolbox): Fact[] {
  const settled = matters.filter(m => m.todos.length || isDropped(m));
  const used = new Set(box.factsOf(settled.flatMap(m => [...m.from, ...m.todos.flatMap(t => t.facts)])).map(f => f.id));
  const covered = (f: Fact) => used.has(f.id) || todosIn(settled).some(t => similarity(`${t.title}${t.why}`, f.statement) >= 0.5);
  return facts.filter(f => f.status === "有效" && (follow[f.id] || heHasIt(f)) && !covered(f));
}

/** 大半空着的表，是等着人照它填的 */
function isForm({ rows }: Table): boolean {
  const cells = rows.flat();
  return cells.filter(c => !c.trim()).length * 2 >= cells.length;
}

/** 只写进了依据、没归进哪件事的。常常是另一样东西混进了这件事，两样里就有一样没人管 */
function misplaced(matters: Matter[], { follow }: Merged, box: Toolbox): { what: string; fact: Fact }[] {
  const sorted = new Set(box.factsOf(matters.flatMap(m => m.from)).map(f => f.id));
  return matters.filter(m => m.from.length).flatMap(m =>
    unique(box.factsOf(m.todos.flatMap(t => t.facts))).filter(f => follow[f.id] && !sorted.has(f.id)).map(fact => ({ what: m.what, fact })));
}

const wordsOf = (f: Fact) => `${f.statement}\n${f.quotes.map(q => q.text).join("\n")}`;

interface AskAgain {
  fact: Fact;
  whom: string;
  /** 原来是怎么问的 */
  before: Fact;
}

/** 情况变了、价要重新问的，哪几条还没有列成去问人。写了为什么不用做的，也算有交代 */
function notAskedAgain(matters: Matter[], { facts, requote = {} }: Merged, box: Toolbox, roster: Roster): AskAgain[] {
  const isAbout = (m: Matter, id: string, cited: string[]) => box.factsOf([...m.from, ...cited]).some(f => f.id === id);
  return Object.entries(requote).flatMap(([id, ask]) => {
    const fact = facts.find(f => f.id === id)!;
    const before = facts.find(f => f.id === ask)!;
    const whom = whomToAsk(before);
    const asks = (m: Matter) => m.todos.some(t => t.action === "询问" && (person(t.to, roster) ?? askedIn(t, roster) ?? PRICER) === whom && isAbout(m, id, t.facts));
    return matters.some(m => (isDropped(m) ? isAbout(m, id, []) : asks(m))) ? [] : [{ fact, whom, before }];
  });
}

/** 材料里和查到的资料里出现过的数 */
const knownAmounts = (merged: Merged, box: Toolbox) => amountsIn([...merged.facts.map(wordsOf), ...box.found]);

const inventedPrice = (text: string, known: Amount[]) => amounts(text).find(a => !isKnown(a, known));

/** 提醒过还写错的：编出来的价整句去掉，周几改成对的 */
function fixText(text: string, known: Amount[], today: string): string {
  const honest = sentences(text).filter(s => !inventedPrice(s, known)).join("").trim();
  return fixWeekdays(honest, today);
}

/** "先给个大概的数"，说的也是价 */
const isPrice = (title: string) => talksPrice(title) || /大概的?数|[报估给]个数/.test(title);

/** 要现在就把价发出去，可依据的记录里没有写是多少钱 */
const noPriceYet = (t: RawTodo, box: Toolbox) =>
  t.state === "要做" && ["发送", "报价"].includes(t.action) && isPrice(t.title) && !amountsIn(box.factsOf(t.facts).map(wordsOf)).length;

/** 价还没有，在等谁：记录里说了在等他回话的，就是他；没说过的，是自己公司还没算出来 */
const priceFrom = (t: RawTodo, { follow }: Merged, box: Toolbox) => t.waitingFor ?? (box.factsOf(t.facts).some(f => follow[f.id] === "在等别人") ? t.to : PRICER);

/** 去问价，可要的是哪种、几样，还在等对方答复：现在问了，管价的人也算不出来。返回还没等到的那一条 */
function askedTooEarly(t: RawTodo, { facts, follow, asked = {} }: Merged, box: Toolbox): Fact | undefined {
  if (t.state !== "要做" || t.action !== "询问" || !(talksPrice(t.title) || /怎么[报算]/.test(t.title))) return undefined;
  const waiting = box.factsOf(t.facts).map(f => facts.find(x => x.id === asked[f.id]) ?? f).filter(f => follow[f.id] === "在等别人");
  // 问的就是要等的那个人，不算早
  return waiting.find(f => f.who && !t.title.includes(f.who) && f.who !== t.to);
}

/** 是他在问我们，却列成了去问他、等他回。返回他问的那一条 */
function turnedAround(t: RawTodo, { follow }: Merged, box: Toolbox, roster: Roster): Fact | undefined {
  if (!["询问", "等回复"].includes(t.action)) return undefined;
  const to = person(t.to, roster) ?? person(t.waitingFor, roster);
  const open = box.factsOf(t.facts).filter(f => follow[f.id]);
  return to && open.every(f => follow[f.id] === "要回答" && f.who === to) ? open[0] : undefined;
}

/** 要回他的话，依据里却只有他问的那一句，和他自己说过的别的话：答案还没找。返回他问的那一条 */
function unanswered(t: RawTodo, { follow }: Merged, box: Toolbox): Fact | undefined {
  if (t.state !== "要做" || t.action !== "发送") return undefined;
  const cited = box.factsOf(t.facts).filter(f => f.status === "有效");
  const question = cited.find(f => follow[f.id] === "要回答");
  return cited.every(f => follow[f.id] === "要回答" || f.who === question?.who) ? question : undefined;
}

/** 这条就是回他的话，他问的是哪一条 */
const repliesTo = (t: RawTodo, { follow }: Merged, box: Toolbox, roster: Roster): Fact | undefined =>
  t.action === "发送" ? box.factsOf(t.facts).find(f => follow[f.id] === "要回答" && f.who !== null && f.who === person(t.to, roster)) : undefined;

/** 列待办时顺手写的答案不算数，写的时候照记录重新找。它编过一句"设备开设备发票，服务另开"，后面的都当真了 */
const answering = (question: Fact) => `回答他问的：${question.statement}`;

/** 去要一样东西，不是问一件事 */
const fetches = (t: RawTodo, box: Toolbox) => t.action === "询问" && box.factsOf(t.facts).some(heHasIt);

/** 同事来问客户那边的事，答案多半在客户自己说过的几条里。来问的就是客户，就没有 */
function customerSaid(asker: string | null, { facts, follow }: Merged): Fact[] {
  const said = facts.filter(f => f.status === "有效" && f.topic === "客户要什么" && f.who !== null && f.who !== OWNER && !follow[f.id]);
  return said.some(f => f.who === asker) ? [] : said;
}

/** 价是他跟我们要的，却去问他多少钱。要问他的是没弄清的要求，不是价。返回他要的那个价 */
function askedBuyer(t: RawTodo, { follow }: Merged, box: Toolbox, roster: Roster): Fact | undefined {
  const to = person(t.to, roster);
  if (t.state !== "要做" || t.action !== "询问" || !to || !talksPrice(t.title)) return undefined;
  const cited = box.factsOf(t.facts);
  if (cited.some(f => follow[f.id] && follow[f.id] !== "答应了要做")) return undefined;
  return cited.find(f => f.topic === "价格" && f.who === to && f.status === "有效" && !f.rule && !amounts(wordsOf(f)).length);
}

/** 说好要写一份的，常常只写了一句"清单发你了"，清单本身没有写 */
const PAPER = /清单|单子|提纲|目录|名单|说明(?!书)/;
const promisedPaper = (t: RawTodo) => t.state === "要做" && t.action === "发送" && PAPER.test(t.title) && !t.write.some(w => w.kind === "一页资料");

/** 要发给他，可依据的记录一条都不能告诉他，多半是认错了人 */
function wrongPerson(t: RawTodo, box: Toolbox, roster: Roster): string[] {
  const to = person(t.to, roster);
  const allowed = unique(box.factsOf(t.facts).filter(f => f.status === "有效").flatMap(f => f.audience));
  const isWrong = t.state === "要做" && ["发送", "报价"].includes(t.action) && to && allowed.length && !allowed.includes(to);
  return isWrong ? [`“${t.what}”写了要给${to}，可是依据的记录一条都不能告诉他，能告诉的只有${allowed.join("、")}。看看记录里说的是该给谁`] : [];
}

function checkAnswer({ matters, headline }: Answer, { merged, tables, today, roster }: Basis, box: Toolbox): string[] {
  const known = knownAmounts(merged, box);
  const todos = todosIn(matters);
  const checkText = (where: string, text: string): string[] => {
    const price = inventedPrice(text, known);
    const [date] = wrongWeekdays(text, today);
    return [
      ...(price ? [`${where}：“${price.raw}”在记录里找不到，不能自己算价`] : []),
      ...(date ? [`${where}：“${date.raw}”不对，${date.day} 是${weekday(date.day)}`] : []),
    ];
  };
  // 同一件事里前面有一条在问、在等，代码会让它跟着等；没有的话，要问清楚到底在等什么。价是要报给他的，去问他本人问不出来
  const stuck = (t: RawTodo, i: number) => noPriceYet(t, box) && !todos.slice(0, i).some(x => x.matter === t.matter && (x.action === "等回复" || (x.action === "询问" && x.to !== t.to)));
  // 发给同一个人的两份，时间一样，或者有一份说不出时间，多半是同一份东西列了两遍。一份是报价、一份不是，就不用问
  const sends = todos.filter(t => t.action === "发送" && t.state === "要做");
  const twice = sends.flatMap((t, i) => sends.slice(0, i).filter(x => x.matter !== t.matter && x.to === t.to && talksPrice(x.title) === talksPrice(t.title) && (x.due === t.due || !x.due || !t.due)).map(x => [x.what, t.what]));
  // 答应了的事，不能凭空变成"等别人"
  const waiting = matters.filter(m => m.todos.some(t => t.action === "等回复")
    && !box.factsOf([...m.from, ...m.todos.flatMap(t => t.facts)]).some(f => ["在等别人", "没问清"].includes(merged.follow[f.id] ?? "")));
  const lookAt = (said: Fact[]) => (said.length ? `，先看 ${said.map(f => noOf(f, box)).join("、")}` : "");
  const used = todos.flatMap(t => t.write.map(w => givenTable(w, tables)));
  const forgotten = tables.filter(t => isForm(t.table) && !used.includes(t.table));
  return [
    ...checkText("headline", headline),
    ...todos.flatMap((t, i) => [
      ...(box.factsOf(t.facts).length ? [] : [`“${t.what}”没有写依据的记录编号`]),
      ...(t.due && !isTime(t.due) ? [`“${t.what}”的 due 要写成 2026-01-05T17:00:00+08:00 或 2026-01-05`] : []),
      ...(t.state === "在等" && !t.waitingFor && !t.to ? [`“${t.what}”没有写在等谁`] : []),
      ...(t.to && !isCall(t.to) ? [`“${t.title}”的 to 只写了一个字“${t.to}”，不是谁的名字，多半是记的时候打错了字。看看别的记录里说的是发给谁`] : []),
      ...(stuck(t, i) ? [`“${t.what}”要现在就把价发出去，可是依据的记录里没有写是多少钱。看看是不是还在等谁回话，是就并成一件事，先“等回复”，这一条改成“在等”；不是，就先写一条去问自己公司里管价的人，不能问要报价的这个人`] : []),
      ...[askedTooEarly(t, merged, box)].filter(f => f !== undefined).map(f => `“${t.title}”问早了：依据里的“${f.subject}”还在等${f.who}答复，等的要是这个价用得上的，就并成一件事：先“等回复”，后面问价、报价的都写“在等”；要是另一样东西，就把它从这条的 facts 里拿掉`),
      ...[turnedAround(t, merged, box, roster)].filter(f => f !== undefined).map(f => `“${t.title}”弄反了：“${f.subject}”是${f.who}在问我们，要回答他，不是去问他、等他。记录里有答案，就写“回${f.who}……”；没有，就先写一条去问自己公司里知道的人，再写一条回他，“在等”`),
      ...[unanswered(t, merged, box)].filter(f => f !== undefined).map(f => `“${t.title}”还没有答案：依据里只有${f.who ?? "他"}问的那一句。到别的记录里找一找：问的要是客户那边的事，客户说过要什么、拿去干什么，就是答案${lookAt(customerSaid(f.who, merged))}。找到了，把那几条的编号也写进 facts，about 里把答案说清；没有，就先写一条去问知道的人，这一条改成“在等”。答案在产品资料里的，不用改`),
      ...(promisedPaper(t) ? [`“${t.title}”要交一份写好的东西，可是 write 里只有消息。再加一份“一页资料”，about 写里面要列哪几样；那份东西要是别人已经做好的，不用我们写，就不用改`] : []),
      ...wrongPerson(t, box, roster),
      ...checkText(`“${t.what}”`, `${t.title}\n${t.dueText ?? ""}\n${t.why}`),
    ]),
    ...uncovered(matters, merged, box).map(f => (merged.follow[f.id] ? `这条要跟进，还没有交代：列成待办，或者写清为什么不用做。${box.show(f)}`
      : `这样东西他只说了有，还没给过来。哪条待办要用，就在那件事里加一条去跟他要；真的用不着，写清为什么。${box.show(f)}`)),
    ...notAskedAgain(matters, merged, box, roster).map(({ fact, whom, before }) => `“${fact.subject}”还没有照现在的情况问过价：原来问的是“${before.statement}”，已经变了。给它单独列一件事：先写一条去问${whom}，再写一条报给要这个价的人，“在等”。别的东西的价是另一件事，各问各的，不要并在一起`),
    ...misplaced(matters, merged, box).map(({ what, fact }) => `要跟进的“${fact.subject}”没有归进哪件事，只写在“${what}”的依据里。它说的要是另一样东西，就给它另列一件事；“${what}”自己还差什么、该去问谁，也要写上`),
    ...waiting.map(m => `“${m.what}”写了要等人回复，可是归进来的记录里，没有一条说在等他。说了的话，把那条记录也归到这件事里；没说过就不用等，现在能动手的写成“要做”，要写的内容也写上`),
    ...twice.map(([a, b]) => `“${a}”和“${b}”都是发给同一个人的。交的是同一份东西就并成一件事，确实是两份就不用改`),
    ...forgotten.map(t => `${t.label}《${t.table.title}》大半还空着，是给我们照着填了交出去的，可是没有哪条待办要交它。看看是哪条待办要用，在那条的 write 里加一份“一页资料”，sheet 写 ${t.label}；真的没人要，才不加`),
  ];
}

/** 提醒过一次还是漏了，就由代码补上。宁可粗糙一点，也不能误事 */
function fallbackTodo(fact: Fact, follow: Follow | undefined, box: Toolbox, roster: Roster): Omit<RawTodo, "matter"> {
  if (!follow) {
    const holder = roster.mentionedIn(fact.statement).find(name => name !== OWNER) ?? null;
    return {
      what: fact.subject, action: "询问", to: holder, title: `跟${holder ?? "他"}要：${fact.subject}`, due: null, dueText: null, state: "要做", waitingFor: null, after: [],
      why: "他只说了有，还没给过来。", facts: [noOf(fact, box)], write: holder ? [{ ...messageTo(holder), about: `请他发过来：${fact.statement}` }] : [],
    };
  }
  const waiting = follow === "在等别人";
  const answering = follow === "要回答" && fact.who !== null;
  const title = answering ? `回${fact.who}` : { 在等别人: "等回话", 没问清: "问清楚", 答应了要做: "答应的事", 要回答: "有人在问" }[follow];
  return {
    what: fact.subject, action: waiting ? "等回复" : answering ? "发送" : "确认", to: waiting || answering ? fact.who : null, title: `${title}：${fact.subject}`,
    due: null, dueText: null, state: waiting ? "在等" : "要做", waitingFor: waiting ? fact.who : null, after: [],
    why: "材料里说到了这件事，还没有下文。", facts: [noOf(fact, box)], write: [],
  };
}

/** 价要照新的重新问，提醒过一次还是没列，也由代码补上 */
function askAgain({ fact, whom, before }: AskAgain, box: Toolbox): Omit<RawTodo, "matter"> {
  return {
    what: fact.subject, action: "询问", to: whom, title: `问${whom}：${fact.subject}`, due: null, dueText: null, state: "要做", waitingFor: null, after: [],
    why: "情况变了，还没照新的问过价。", facts: [fact, before].map(f => noOf(f, box)),
    write: [{ ...messageTo(whom), about: `问她“${fact.subject}”照现在的情况该怎么报` }],
  };
}

// ---------- 变成待办 ----------

/** 写的是编号（"1号"）就等于没认出来 */
const person = (call: string | null, roster: Roster) => {
  const name = call && isCall(call) && !isLabel(call) ? roster.nameOf(call) : null;
  return name === OWNER ? null : name;
};

/** 标题写着"问研发……""问某姐……"，忘了另外写问谁的，就是问他。不补的话，就不会替她写好这条消息 */
function askedIn({ action, title }: Pick<RawTodo, "action" | "title">, roster: Roster): string | null {
  const [, whom] = /^(?:去)?问(?:一下|问)?(.+)/.exec(title.trim()) ?? [];
  if (action !== "询问" || !whom) return null;
  return teamAt(whom) ?? roster.mentionedIn(whom).find(name => name !== OWNER && roster.callsOf(name).some(call => whom.startsWith(call))) ?? null;
}

/** 期限另有一栏，标题开头的"周一五点前""明天下班前"不用再写一遍。没填期限的留着，去掉就没处看了 */
const BY_WHEN = /^(?=.*(?:周|星期|礼拜|[今明后]天|下班|中午|\d|点)[^前]*前)[^前，,。；]{1,16}前[，,]?(?=[把将给发问报交送寄做准催请回跟和])/;
const titleOf = ({ title, due, dueText }: RawTodo) => (due || dueText ? title.trim().replace(BY_WHEN, "") : title.trim());

function toTodo(run: Run, raw: RawTodo, box: Toolbox, roster: Roster): Todo {
  const waitingFor = raw.state === "在等" ? person(raw.waitingFor, roster) : null;
  const to = person(raw.to, roster) ?? waitingFor ?? askedIn(raw, roster);
  const key = [raw.what, raw.action, to ?? "自己"].join("|");
  return {
    id: todoId(run, key), projectId: run.input.projectId, key, title: titleOf(raw), to,
    due: tidyTime(raw.due), dueText: raw.dueText?.trim() || null,
    state: raw.state, waitingFor: raw.state === "在等" ? waitingFor ?? to ?? "对方" : null,
    after: [], missing: null, why: raw.why.trim(), factIds: unique(box.factsOf(raw.facts).map(f => f.id)).slice(0, MOST_BASIS),
    draftId: null, removed: false, editedByUser: false,
  };
}

const todoId = (run: Run, key: string) => `t${fingerprint(run.input.projectId, key).slice(0, 10)}`;

/** 两条不同的待办写成了同一个 key，会互相盖掉，后一条加个号 */
function sameKeyOnce(todos: Todo[]): Todo[] {
  const used = new Set<string>();
  return todos.map(t => {
    let key = t.key;
    for (let n = 2; used.has(key); n++) key = t.key.replace("|", `${n}|`);
    used.add(key);
    return { ...t, key };
  });
}

/** 要等的事先有结果。别的事，模型写的是名字，换成那件事的待办，找不到的不写；同一件事里，前面一条在等人回话，后面的就跟着等 */
function linkAfter(raws: RawTodo[], todos: Todo[]): Todo[] {
  const keysOf = (fits: (raw: RawTodo, i: number) => boolean) => raws.flatMap((raw, i) => (fits(raw, i) ? [todos[i]!.key] : []));
  const isIn = (matter: number, raw: RawTodo) => raw.matter === matter || Boolean(raw.also?.includes(matter));
  return todos.map((todo, i) => {
    const { matter, after } = raws[i]!;
    const waits = keysOf((raw, j) => isIn(matter, raw) && j < i && (raw.action === "等回复" || (raw.action === "询问" && todo.state === "在等")));
    // 答应了时间的，不能停下来等别的事。停下来就不会替她写好，到时候就误事了
    const others = todo.state === "要做" && todo.due ? [] : after.flatMap(what => {
      const like = raws.filter(raw => raw.matter !== matter).map(raw => ({ matter: raw.matter, score: raw.what === what ? 1 : similarity(raw.what, what) })).sort((a, b) => b.score - a.score)[0];
      return like && like.score >= 0.6 ? keysOf(raw => isIn(like.matter, raw)) : [];
    });
    return { ...todo, after: unique([...waits, ...others]) };
  });
}

/** 甲等乙、乙又等甲，就谁都动不了：后面那条不等 */
function withoutLoops(todos: Todo[]): Todo[] {
  const after = new Map<string, string[]>();
  const leadsTo = (from: string, target: string): boolean => from === target || (after.get(from) ?? []).some(key => leadsTo(key, target));
  return todos.map(todo => {
    const kept = (todo.after ?? []).filter(key => !leadsTo(key, todo.key));
    after.set(todo.key, kept);
    return { ...todo, after: kept };
  });
}

/** 前一件还没有结果，后一件就动不了手：模型写成"要做"的，改成跟着一起等 */
function waitTogether(todos: Todo[]): Todo[] {
  return todos.map(todo => {
    const first = todos.find(t => todo.after?.includes(t.key) && t.state !== "已解决" && (t.waitingFor ?? t.to));
    return todo.state === "要做" && first ? { ...todo, state: "在等", waitingFor: first.waitingFor ?? first.to } : todo;
  });
}

// ---------- 接上使用者的改动 ----------

const whatOf = (key: string) => key.split("|")[0]!;
const rest = (key: string) => key.split("|").slice(1).join("|");

/** 换了说法也要认得出是同一条：动作和对象一样，说的事像，或者依据的记录一样 */
function likeness(before: Todo, now: Todo): number {
  if (before.key === now.key) return 3;
  if (rest(before.key) !== rest(now.key)) return 0;
  const shared = before.factIds.filter(id => now.factIds.includes(id)).length / Math.max(1, Math.min(before.factIds.length, now.factIds.length));
  const like = similarity(whatOf(before.key), whatOf(now.key));
  return like >= 0.5 || shared >= 0.5 ? like + shared : 0;
}

/** 每条旧待办最多对上一条新的，最像的先配 */
function pairUp(before: Todo[], now: Todo[]): Map<Todo, Todo> {
  const options = now.flatMap(n => before.map(b => ({ n, b, score: likeness(b, n) }))).filter(o => o.score > 0).sort((x, y) => y.score - x.score);
  const pairs = new Map<Todo, Todo>();
  const taken = new Set<Todo>();
  for (const { n, b } of options) if (!pairs.has(n) && !taken.has(b)) {
    pairs.set(n, b);
    taken.add(b);
  }
  return pairs;
}

/** 排"要写哪几份"时用得到的 */
interface Around {
  tables: GivenTable[];
  facts: Fact[];
  roster: Roster;
}

function keepEdits(run: Run, now: Todo[], writes: RawTodo["write"][], around: Around): Omit<Plan, "headline"> {
  const before = run.input.previous.todos.filter(t => t.projectId === run.input.projectId);
  const pairs = pairUp(before, now);
  const newKey = new Map(now.map(t => [t.key, pairs.get(t)?.key ?? t.key]));

  const merged = now.map((t): Todo => {
    const old = pairs.get(t);
    const after = t.after?.map(k => newKey.get(k) ?? k);
    if (!old) return { ...t, id: todoId(run, t.key), after };
    const hers = old.editedByUser ? { title: old.title, state: old.state, waitingFor: old.state === "在等" ? t.waitingFor ?? old.waitingFor : null, editedByUser: true } : {};
    return { ...t, id: old.id, key: old.key, after, removed: old.removed, draftId: old.draftId, ...hers };
  });
  // 她去掉的、改过的，这次没列出来也要留着，不然改动就丢了
  const matched = new Set(pairs.values());
  const kept = before.filter(t => !matched.has(t) && (t.removed || t.editedByUser)).map(t => ({ ...t, missing: null, ...basisNow(run, t, around.facts) }));
  const todos = [...merged, ...kept];
  const keys = new Set(todos.map(t => t.key));

  const jobs = merged
    .flatMap((t, i) => (t.state === "要做" && !t.removed ? toJobs(run, t, writes[i] ?? [], around) : []))
    .filter((job, i, all) => all.findIndex(j => j.draftId === job.draftId) === i);
  const resting = [...merged.filter(isPast), ...kept].map(t => t.key);
  return { todos: todos.map(t => ({ ...t, after: t.after?.filter(k => keys.has(k) && k !== t.key) ?? [] })), jobs, resting };
}

const isPast = (t: Todo) => t.removed || t.state === "已解决";

/** 依据的材料可能已经去掉了，还在用的待办不能指着没有了的记录。办完的、去掉的只是留个底，不动它 */
function basisNow(run: Run, t: Todo, facts: Fact[]): Pick<Todo, "factIds" | "why"> {
  const factIds = isPast(t) ? t.factIds : unique(t.factIds.map(id => findAgain(run, facts, id)?.id).filter(id => id !== undefined));
  return { factIds, why: t.factIds.length && !factIds.length ? "原来的依据已经没有了，请你看一下还要不要做。" : t.why };
}

/** 照哪份表做。只有一份空表等着填、模型又没写照哪份，那就是它 */
function givenTable({ sheet, kind }: RawTodo["write"][number], tables: GivenTable[]): Table | undefined {
  const forms = tables.filter(t => isForm(t.table));
  return (tables.find(t => t.label === sheet?.trim()) ?? (kind === "一页资料" && forms.length === 1 ? forms[0] : undefined))?.table;
}

/** 有人更正过某一栏的名字，就用新名字；没有哪条记录说过要改的，还是照原来的 */
function tableFor(write: RawTodo["write"][number], { tables, facts }: Around): Table | null {
  const { columns } = write;
  const table = givenTable(write, tables);
  if (!table) return null;
  // 说过几次的，听最晚的那次
  const said = facts.filter(f => f.status === "有效").sort((a, b) => compareTime(b.time, a.time)).map(wordsOf);
  const newName = (column: string) => said.map(words => newNameOf(column, words)).find(Boolean);
  const agreed = (from: string, to: string) => said.some(words => [from, to].every(name => words.includes(name)));
  const wanted = columns?.length === table.columns.length ? columns.map(c => c.trim()) : table.columns;
  return { ...table, columns: table.columns.map((name, i) => newName(name) ?? (wanted[i] && agreed(name, wanted[i]) ? wanted[i] : name)) };
}

/** 编号由待办和收件人算出来：重新整理时认得出是同一份，也能反过来找到它是哪条待办的 */
export const draftIdOf = (run: Run, todoKey: string, to: string, kind: Draft["kind"]) => `d${fingerprint(run.input.projectId, todoKey, to, kind).slice(0, 10)}`;

/** 要跟人说的事，一定替她写好一条给这个人的消息，模型忘了写也补上 */
const TALKING = ["发送", "询问", "报价", "确认", "安排"];
const messageTo = (to: string): RawTodo["write"][number] => ({ to, via: null, kind: "消息", about: "", sheet: null, columns: null });

/** 写消息的看不到同时在写的那一页，要告诉它随消息发的是什么，不然它会乱说 */
function describePage(table: Table | null): string {
  if (!table) return "一页资料";
  const filled = table.rows.flat().filter(cell => cell.trim() && !talksPrice(cell)).slice(0, 6);
  return `一页资料，照《${nameOf(table)}》的列做：${table.columns.join("、")}${filled.length ? `。原表里已经填了：${filled.join("、")}，消息里要说到这几样；别的格子还空着` : ""}`;
}

function toJobs(run: Run, todo: Todo, asked: RawTodo["write"], around: Around): WriteJob[] {
  const spoken = !todo.to || !TALKING.includes(todo.key.split("|")[1]!) || asked.some(w => person(w.to, around.roster) === todo.to);
  const writes = spoken ? asked : [...asked, messageTo(todo.to!)];
  const page = writes.find(w => w.kind === "一页资料");
  return writes.flatMap((w): WriteJob[] => {
    const to = person(w.to, around.roster);
    // 这件事是对某工做的，写的却是给业主看的，那就是托某工转交：他也会看到
    const via = person(w.via, around.roster) ?? todo.to;
    if (!to) return [];
    return [{
      draftId: draftIdOf(run, todo.key, to, w.kind),
      todoKey: todo.key, what: whatOf(todo.key), about: w.about.trim() || (w.kind === "消息" ? todo.title : ""), action: todo.key.split("|")[1] ?? "", to, via: via === to ? null : via, kind: w.kind,
      table: tableFor(w, around),
      attached: w.kind === "消息" && page ? describePage(tableFor(page, around)) : null,
      due: todo.due, factIds: todo.factIds,
    }];
  });
}
