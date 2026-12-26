// 核对模型列的待办：哪里不对，用一句话说清，请它重列。每一样都是真模型漏过的，所以不靠提示词，用代码查。
import type { Fact } from "../../shared/types";
import { isTime, weekday, wrongWeekdays } from "../dates";
import { type Amount, amounts, amountsIn, isKnown, talksPrice } from "../../shared/money";
import { isCall, OWNER, type Roster } from "../names";
import type { Table } from "../rules";
import { similarity, unique } from "../text";
import type { Toolbox } from "../tools";
import { PRICER } from "./audience";
import { type Merged, whomToAsk } from "./merge";
import type { Look } from "./recheck";
import { type Answer, askedIn, type Basis, type GivenTable, type Matter, noOf, person, type RawTodo, todosIn, wordsOf } from "./todo-raw";

/** 她问还有没有，他答"有的"：东西还在他那儿 */
export const heHasIt = ({ who, quotes }: Fact) => who === OWNER && quotes.some((q, i) => /^[^，。,]{0,6}有(?:的|啊|呢|呀|$|[，。,])/.test(q.text) && /有[^。？?]{0,12}(?:吗|么|没)/.test(quotes[i - 1]?.text ?? ""));

/** 再看一眼时看出来的毛病，写给它改 */
export function describeLook(t: RawTodo, { kind, labels, now, whom }: Look): string {
  const basis = `${now}（看 ${labels.join("、")}）`;
  if (kind === "问") return `“${t.title}”不用问了，记录里已经有答案：${basis}。去掉这一条；有人在等这个答案的，写一条“发送”告诉他，“要做”，这几条的编号也写进 facts，about 里把答案说清`;
  const first = whom.length ? `先去跟${whom.join("、")}要、去问` : "先去要、去问，该找谁看记录，要的是价就问自己公司里管价的人";
  const then = t.due ? "这一条答应了时间，还是“要做”，about 里写清有了什么、还在等什么，不要说成已经发了" : "这一条改成“在等”";
  return `“${t.title}”还发不出去：${basis}。${first}，没有列这样的待办就加一条，已经问过、在等他回的不用再问；${then}`;
}

/** 模型说这件事不用做，也写了原因 */
export const isDropped = (m: Matter) => !m.todos.length && Boolean(m.skip?.trim());

/** 标着"要跟进"、却没有交代的记录：没有列成待办，也没说为什么不用做。归在一起的几条说的是一件事，列了就都有交代了 */
export function uncovered(matters: Matter[], { facts, follow }: Merged, box: Toolbox): Fact[] {
  const settled = matters.filter(m => m.todos.length || isDropped(m));
  const used = new Set(box.factsOf(settled.flatMap(m => [...m.from, ...m.todos.flatMap(t => t.facts)])).map(f => f.id));
  const covered = (f: Fact) => used.has(f.id) || todosIn(settled).some(t => similarity(`${t.title}${t.why}`, f.statement) >= 0.5);
  return facts.filter(f => f.status === "有效" && (follow[f.id] || heHasIt(f)) && !covered(f));
}

/** 大半空着的表，是等着人照它填的 */
export function isForm({ rows }: Table): boolean {
  const cells = rows.flat();
  return cells.filter(c => !c.trim()).length * 2 >= cells.length;
}

/** 只写进了依据、没归进哪件事的。常常是另一样东西混进了这件事，两样里就有一样没人管 */
function misplaced(matters: Matter[], { follow }: Merged, box: Toolbox): { what: string; fact: Fact }[] {
  const sorted = new Set(box.factsOf(matters.flatMap(m => m.from)).map(f => f.id));
  return matters.filter(m => m.from.length).flatMap(m =>
    unique(box.factsOf(m.todos.flatMap(t => t.facts))).filter(f => follow[f.id] && !sorted.has(f.id)).map(fact => ({ what: m.what, fact })));
}

export interface AskAgain {
  fact: Fact;
  whom: string;
  /** 原来是怎么问的 */
  before: Fact;
}

/** 情况变了、价要重新问的，哪几条还没有列成去问人。写了为什么不用做的，也算有交代 */
export function notAskedAgain(matters: Matter[], { facts, requote = {} }: Merged, box: Toolbox, roster: Roster): AskAgain[] {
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
export const knownAmounts = (merged: Merged, box: Toolbox) => amountsIn([...merged.facts.map(wordsOf), ...box.found]);

export const inventedPrice = (text: string, known: Amount[]) => amounts(text).find(a => !isKnown(a, known));

/** "先给个大概的数"，说的也是价 */
export const isPrice = (title: string) => talksPrice(title) || /大概的?数|[报估给]个数/.test(title);

/** 要现在就把价发出去，可依据的记录里没有写是多少钱 */
export const noPriceYet = (t: RawTodo, box: Toolbox) =>
  t.state === "要做" && ["发送", "报价"].includes(t.action) && isPrice(t.title) && !amountsIn(box.factsOf(t.facts).map(wordsOf)).length;

/** 去问价，可要的是哪种、几样，还在等对方答复：现在问了，管价的人也算不出来。返回还没等到的那一条 */
export function askedTooEarly(t: RawTodo, { facts, follow, asked = {} }: Merged, box: Toolbox): Fact | undefined {
  if (t.state !== "要做" || t.action !== "询问" || !(talksPrice(t.title) || /怎么[报算]/.test(t.title))) return undefined;
  const waiting = box.factsOf(t.facts).map(f => facts.find(x => x.id === asked[f.id]) ?? f).filter(f => follow[f.id] === "在等别人");
  // 问的就是要等的那个人，不算早
  return waiting.find(f => f.who && !t.title.includes(f.who) && f.who !== t.to);
}

/** 是他在问我们，却列成了去问他、等他回。返回他问的那一条 */
export function turnedAround(t: RawTodo, { follow }: Merged, box: Toolbox, roster: Roster): Fact | undefined {
  if (!["询问", "等回复"].includes(t.action)) return undefined;
  const to = person(t.to, roster) ?? person(t.waitingFor, roster);
  const open = box.factsOf(t.facts).filter(f => follow[f.id]);
  return to && open.every(f => follow[f.id] === "要回答" && f.who === to) ? open[0] : undefined;
}

/** 要回他的话，依据里却只有他问的那一句，和他自己说过的别的话：答案还没找。返回他问的那一条 */
export function unanswered(t: RawTodo, { follow }: Merged, box: Toolbox): Fact | undefined {
  if (t.state !== "要做" || t.action !== "发送") return undefined;
  const cited = box.factsOf(t.facts).filter(f => f.status === "有效");
  const question = cited.find(f => follow[f.id] === "要回答");
  return cited.every(f => follow[f.id] === "要回答" || f.who === question?.who) ? question : undefined;
}

/** 这条就是回他的话，他问的是哪一条 */
export const repliesTo = (t: RawTodo, { follow }: Merged, box: Toolbox, roster: Roster): Fact | undefined =>
  t.action === "发送" ? box.factsOf(t.facts).find(f => follow[f.id] === "要回答" && f.who !== null && f.who === person(t.to, roster)) : undefined;

/** 同事来问客户那边的事，答案多半在客户自己说过的几条里。来问的就是客户，就没有 */
export function customerSaid(asker: string | null, { facts, follow }: Merged): Fact[] {
  const said = facts.filter(f => f.status === "有效" && f.topic === "客户要什么" && f.who !== null && f.who !== OWNER && !follow[f.id]);
  return said.some(f => f.who === asker) ? [] : said;
}

/** 价是他跟我们要的，却去问他多少钱。要问他的是没弄清的要求，不是价。返回他要的那个价 */
export function askedBuyer(t: RawTodo, { follow }: Merged, box: Toolbox, roster: Roster): Fact | undefined {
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

export function checkAnswer({ matters, headline }: Answer, { merged, tables, today, roster }: Basis, box: Toolbox): string[] {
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

/** 照哪份表做。只有一份空表等着填、模型又没写照哪份，那就是它 */
export function givenTable({ sheet, kind }: RawTodo["write"][number], tables: GivenTable[]): Table | undefined {
  const forms = tables.filter(t => isForm(t.table));
  return (tables.find(t => t.label === sheet?.trim()) ?? (kind === "一页资料" && forms.length === 1 ? forms[0] : undefined))?.table;
}
