// 提醒过一遍还是不对的，和不值得再问一遍的，由代码直接改。宁可粗糙一点，也不能误事。
import type { Fact } from "../../shared/types";
import { fixWeekdays } from "../dates";
import type { Amount } from "../../shared/money";
import { OWNER, type Roster } from "../names";
import type { Follow } from "../prompts";
import { sentences, similarity, unique } from "../text";
import type { Toolbox } from "../tools";
import { PRICER } from "./audience";
import type { Merged } from "./merge";
import type { Look } from "./recheck";
import { type Basis, type Matter, messageTo, noOf, person, type RawTodo } from "./todo-raw";
import { type AskAgain, askedBuyer, customerSaid, heHasIt, inventedPrice, isPrice, repliesTo, unanswered } from "./todo-check";

/** 提醒过一次还是没改的，由代码改：有了答案的不再去问，等着它的就能动手了；还发不出去、又没答应哪天给的，先等着 */
export function settle(listed: RawTodo[], looks: Map<RawTodo, Look>, roster: Roster): RawTodo[] {
  const answered = listed.filter(t => looks.get(t)?.kind === "问");
  return listed.filter(t => !answered.includes(t)).map((t): RawTodo => {
    const asked = answered.find(a => a.matter === t.matter && t.state === "在等" && person(t.waitingFor, roster) === person(a.to, roster));
    if (asked) return { ...t, state: "要做", waitingFor: null, facts: unique([...t.facts, ...looks.get(asked)!.labels]) };
    const holder = t.due ? undefined : looks.get(t)?.whom[0];
    return holder ? { ...t, state: "在等", waitingFor: holder } : t;
  });
}

/** 他在问我们，还说要等他先给答案，就转圈了：这样的不算 */
export function dropCircular(looks: Map<RawTodo, Look>, { merged, roster }: Basis, box: Toolbox): Map<RawTodo, Look> {
  const useful = [...looks].flatMap(([t, look]): [RawTodo, Look][] => {
    const asker = repliesTo(t, merged, box, roster)?.who;
    const whom = look.whom.filter(name => !asker || (person(name, roster) ?? name) !== asker);
    return look.whom.length && !whom.length ? [] : [[t, { ...look, whom }]];
  });
  return new Map(useful);
}

/** 价是他跟我们要的，却去问他多少钱：改成问自己公司里管价的人，后面在等他给价的，也改成等这个人 */
export function askOurs(listed: RawTodo[], merged: Merged, box: Toolbox, roster: Roster): RawTodo[] {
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
export function bringAnswers(t: RawTodo, merged: Merged, box: Toolbox): RawTodo {
  const question = unanswered(t, merged, box);
  return question ? { ...t, facts: [...t.facts, ...customerSaid(question.who, merged).map(f => noOf(f, box))] } : t;
}

/** 提醒过还是没有答案就要回他的。钱上的事，先问管价的同事，问到了再回 */
export function askFirst(t: RawTodo, listed: RawTodo[], merged: Merged, box: Toolbox): RawTodo[] {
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
export function keepPromise(t: RawTodo, { follow }: Merged, box: Toolbox): RawTodo {
  const promised = box.factsOf(t.facts).find(f => f.who === OWNER && follow[f.id] === "答应了要做");
  if (t.action !== "发送" || t.state !== "在等" || !t.due || !t.to || !promised || isPrice(t.title)) return t;
  return { ...t, state: "要做", waitingFor: null, write: [{ ...messageTo(t.to), about: `先给他回个信：${promised.statement.replace(/。$/, "")}。有了的说有了，还没有答案的照实说还在问谁，不要写成已经发了` }] };
}

/** 问过了、正等他答复的，不再问他一遍 */
export function dropAsked(todos: Matter["todos"], { asked = {} }: Merged, box: Toolbox): Matter["todos"] {
  const waiting = (to: string | null) => todos.some(t => t.action === "等回复" && t.to === to);
  return todos.filter(t => !(t.action === "询问" && waiting(t.to) && box.factsOf(t.facts).some(f => f.id in asked)));
}

/** 两件事里写了几乎一样的一条，只留前面那条，依据并过去。都在等他回话、一条的依据另一条里全有的，也是一回事，留依据多的 */
export function onlyOnce(raws: RawTodo[], box: Toolbox, roster: Roster): RawTodo[] {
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

/** 提醒过还写错的：编出来的价整句去掉，周几改成对的 */
export function fixText(text: string, known: Amount[], today: string): string {
  const honest = sentences(text).filter(s => !inventedPrice(s, known)).join("").trim();
  return fixWeekdays(honest, today);
}

/** 价还没有，在等谁：记录里说了在等他回话的，就是他；没说过的，是自己公司还没算出来 */
export const priceFrom = (t: RawTodo, { follow }: Merged, box: Toolbox) => t.waitingFor ?? (box.factsOf(t.facts).some(f => follow[f.id] === "在等别人") ? t.to : PRICER);

/**
 * 列待办时顺手写的答案不算数，写的时候照记录重新找。它编过一句"设备开设备发票，服务另开"，后面的都当真了。
 * 同事来问客户那边的事，光写一句"还没答他"，它就真的回"还没问清楚"。所以给他的原话，再说清答案在哪儿。
 */
export function answering(question: Fact, merged: Merged): string {
  if (!customerSaid(question.who, merged).length) return `回答他问的：${question.statement}`;
  return `他问的是“${question.quotes.at(-1)?.text ?? question.subject}”。答案从记录里找，客户说过拿去做什么、跟什么对着用的就是。只说答得上这一问的，客户别的要求他没问，不要列`;
}

/** 去要一样东西，不是问一件事 */
export const fetches = (t: RawTodo, box: Toolbox) => t.action === "询问" && box.factsOf(t.facts).some(heHasIt);

/** 提醒过一次还是漏了，就由代码补上。宁可粗糙一点，也不能误事 */
export function fallbackTodo(fact: Fact, follow: Follow | undefined, box: Toolbox, roster: Roster): Omit<RawTodo, "matter"> {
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
export function askAgain({ fact, whom, before }: AskAgain, box: Toolbox): Omit<RawTodo, "matter"> {
  return {
    what: fact.subject, action: "询问", to: whom, title: `问${whom}：${fact.subject}`, due: null, dueText: null, state: "要做", waitingFor: null, after: [],
    why: "情况变了，还没照新的问过价。", facts: [fact, before].map(f => noOf(f, box)),
    write: [{ ...messageTo(whom), about: `问她“${fact.subject}”照现在的情况该怎么报` }],
  };
}
