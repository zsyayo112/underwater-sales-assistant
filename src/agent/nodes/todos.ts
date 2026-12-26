// 列待办：接下来要做什么、给谁、什么时候。由一个能查资料的 agent 来列，代码再核对，最后接上使用者自己的改动。
import type { Fact, Material, Todo } from "../../shared/types";
import { calendar, compareTime, dayOf, isTime, showTime, tidyTime } from "../dates";
import { openLookup } from "../lookup";
import { amounts, talksPrice } from "../../shared/money";
import { OWNER, type Roster } from "../names";
import { TODOS } from "../prompts";
import { askWithTools, latestTime, type Run } from "../run";
import { similarity, unique } from "../text";
import { openToolbox, type Toolbox, type ToolName } from "../tools";
import { teamAt } from "./audience";
import { type Merged, whomToAsk } from "./merge";
import { lookAgain } from "./recheck";
import { readTable } from "./tables";
import { askedIn, type Basis, type GivenTable, messageTo, noOf, person, type RawTodo, todosIn, wordsOf } from "./todo-raw";
import { askedTooEarly, checkAnswer, describeLook, heHasIt, isDropped, isForm, knownAmounts, noPriceYet, notAskedAgain, repliesTo, turnedAround, uncovered } from "./todo-check";
import { answering, askAgain, askFirst, askOurs, bringAnswers, dropAsked, dropCircular, fallbackTodo, fetches, fixText, keepPromise, onlyOnce, priceFrom, settle } from "./todo-fix";
import { keepEdits, type Plan, todoId } from "./todo-edits";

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
      if (asker) return { ...t, action: "发送" as const, to: asker.who, state: "要做" as const, waitingFor: null, what, title: `回${asker.who}：${asker.subject}`, why: fix(t.why), write: [{ ...messageTo(asker.who!), about: answering(asker, merged) }] };
      // 没有价就不能发，要什么还没定也不用急着问价，等有了再说。不然会替她写出一条"价格发你了"
      const early = askedTooEarly(t, merged, box);
      const held = early ? { state: "在等" as const, waitingFor: early.who } : noPriceYet(t, box) ? { state: "在等" as const, waitingFor: priceFrom(t, merged, box) } : {};
      const question = repliesTo(t, merged, box, basis.roster);
      return { ...t, ...held, what, title: fix(t.title) || `${t.action}：${what}`, why: fix(t.why), ...(question && { write: t.write.map(w => (w.kind === "消息" ? { ...w, about: answering(question, merged) } : w)) }) };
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
