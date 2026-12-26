// 用代码检查写好的稿子。模型可能会忘、会漏，这些硬规则不靠它自觉。
import type { Draft, Fact } from "../shared/types";
import { dayOf, datesIn, weekday } from "./dates";
import { type Amount, amounts, amountsIn, flat, isKnown, spokenHints, talksPrice } from "../shared/money";
import { bare, coverage, isPlain, pairs, sentences, unique } from "./text";

/** 材料里给的一张表 */
export interface Table {
  title: string;
  columns: string[];
  rows: string[][];
}

/** 开检查单要的材料 */
export interface CheckInput {
  /** 收件人和转交的人都能看的有效记录 */
  allowed: Fact[];
  /** 其余的记录。稿子里露出来就是泄露 */
  hidden: Fact[];
  /** 公司和产品说明 */
  product: string;
  /** 要照着哪张表的列来做 */
  table: Table | null;
  /** 这份稿子里不能出现的公司名，没有这条规则就是空的 */
  bannedNames: string[];
  /** 材料里最近的一天，用来判断"1 月 5 日"是哪一年 */
  today: string;
  /** 待办的期限，算有依据的日期 */
  due: string | null;
  /** 这条消息带着一份东西一起发 */
  sentAlong?: boolean;
  /** 收件人就是公司里管价的同事。"报价"两个字可以跟他说，是多少钱还是只能写他看得到的 */
  setsPrice?: boolean;
}

/** 检查单。一份稿子要查好几遍，每遍都用得上的先算好 */
export interface CheckList extends Pick<CheckInput, "table" | "bannedNames" | "today" | "sentAlong"> {
  /** 收件人能看到的全部文字 */
  open: string;
  /** 他能看到的价；一个都没有，稿子里就连"价钱"都不能提 */
  prices: Amount[];
  mayTalkPrice: boolean;
  /** 不能让他知道的价 */
  secretPrices: (number | null)[];
  secrets: Secret[];
  /** 有依据的日期 */
  days: Set<string>;
}

interface Secret {
  subject: string;
  /** 只有这条记录里才有的字眼 */
  words: string[];
}

const wordsOf = (facts: Fact[]) => facts.map(f => [f.subject, f.statement, ...f.quotes.map(q => q.text)].join("\n")).join("\n");

/** 收件人看不到的每条记录，去掉他本来就能看到的字眼，剩下的才算秘密。表格是特意给他做的，表名、列名和已经填好的格子不算 */
function secretsIn(hidden: Fact[], open: string, table: Table | null): Secret[] {
  const known = pairs([open, ...(table ? [table.title, ...table.columns, ...table.rows.flat()] : [])].join("\n"));
  return hidden.map(f => ({ subject: f.subject, words: [...pairs(`${f.subject}，${f.statement}`)].filter(p => !known.has(p) && !isPlain(p)) }));
}

export function openCheck({ allowed, hidden, product, table, bannedNames, today, due, sentAlong, setsPrice }: CheckInput): CheckList {
  const facts = wordsOf(allowed);
  const open = `${facts}\n${product}`;
  return {
    table, bannedNames, today, open, sentAlong,
    prices: amountsIn([open]),
    mayTalkPrice: Boolean(setsPrice) || allowed.some(f => talksPrice(wordsOf([f]))),
    secretPrices: amountsIn([wordsOf(hidden)]).map(a => a.yuan),
    secrets: secretsIn(hidden, open, table),
    days: new Set([dayOf(today), ...(due ? [dayOf(due)] : []), ...datesIn(facts, today).map(d => d.day), ...allowed.flatMap(f => (f.time ? [dayOf(f.time)] : []))]),
  };
}

export interface Problem {
  /** 稿子里的原句；说的是整份稿子时是 null */
  sentence: string | null;
  why: string;
  /** 收件人不该看到的。改不掉就要从稿子里拿掉 */
  leak: boolean;
}

export type Paper = Pick<Draft, "title" | "body" | "sheet">;

/** 收件人真正看得到的每一处文字 */
export const partsOf = (paper: Paper): string[] =>
  [paper.title, paper.body, ...(paper.sheet ? [paper.sheet.heading, paper.sheet.notice, paper.sheet.columns.join(" "), ...paper.sheet.rows.map(r => r.join(" "))] : [])].filter(t => t.trim());

export function checkPaper(paper: Paper, list: CheckList): Problem[] {
  const parts = partsOf(paper);
  return [
    ...parts.flatMap(p => checkMoney(p, list)),
    ...parts.flatMap(p => checkNames(p, list)),
    ...parts.flatMap(p => checkHidden(p, list)),
    ...parts.flatMap(p => checkDates(p, list)),
    ...checkTable(paper, list),
    ...(list.sentAlong ? checkSentNow(paper.body) : []),
  ];
}

// ---------- 价格 ----------

/** 稿子里的每个价，都要能在收件人看得到的记录里找到同一个数 */
function checkMoney(part: string, list: CheckList): Problem[] {
  const wrongIn = (text: string) => [
    ...amounts(text).filter(a => !isKnown(a, list.prices)).map(a => a.raw),
    ...spokenHints(text, list.secretPrices).filter(raw => !flat(list.open).includes(raw)),
  ];
  const found = sentences(part).flatMap((s): Problem[] => {
    const wrong = wrongIn(s);
    if (wrong.length) return [{ sentence: s.trim(), why: `“${wrong[0]}”在他能看的记录里找不到`, leak: true }];
    if (talksPrice(s) && !list.mayTalkPrice) return [{ sentence: s.trim(), why: "提到了价钱，他能看的记录里没有价钱的事", leak: true }];
    return [];
  });
  // 价被换行拆成两截时，一句一句看是看不出来的，要连起来再看一遍
  if (!found.length && wrongIn(part).length) return [{ sentence: part.trim(), why: "里面有一个拆开写的价", leak: true }];
  return found;
}

// ---------- 不能出现的名字和事情 ----------

function checkNames(part: string, list: CheckList): Problem[] {
  return sentences(part).flatMap(s => {
    const name = list.bannedNames.find(n => bare(s).includes(bare(n)));
    return name ? [{ sentence: s.trim(), why: `说好了先不写公司名，这里出现了“${name}”`, leak: true }] : [];
  });
}

/** 换个说法写出来也不行：一句话里撞上好几个秘密的字眼，就算说漏了 */
function checkHidden(part: string, list: CheckList): Problem[] {
  return sentences(part).flatMap(s => {
    const said = pairs(s);
    const leaked = list.secrets.find(({ words }) => {
      const hits = words.filter(w => said.has(w)).length;
      return hits >= 5 || (hits >= 3 && hits / words.length >= 0.5);
    });
    return leaked ? [{ sentence: s.trim(), why: `说到了“${leaked.subject}”，这件事他现在不该看到`, leak: true }] : [];
  });
}

// ---------- 日期 ----------

function checkDates(part: string, list: CheckList): Problem[] {
  return sentences(part).flatMap(s =>
    datesIn(s, list.today).flatMap((d): Problem[] => {
      const right = weekday(d.day);
      if (d.saidWeekday && d.saidWeekday !== right) return [{ sentence: s.trim(), why: `${d.day} 是${right}，不是${d.saidWeekday}`, leak: false }];
      return list.days.has(d.day) ? [] : [{ sentence: s.trim(), why: `“${d.raw}”这个日期没有依据`, leak: false }];
    }));
}

/** "周一五点前发你""做好了发你" */
const NOT_YET = /(?:(?<![之以])前|(?:做|弄|准备)好(?:了|后|以后)?)[^，。；！？\n]{0,8}(?:发|传|交|给)给?(?:你|您)/;

/** 消息和东西是一起发出去的，还写着"周一前发你"，对方就不知道到底发了没有 */
const checkSentNow = (body: string): Problem[] =>
  sentences(body).filter(s => NOT_YET.test(s)).map(s => ({ sentence: s.trim(), why: "东西和这条消息是一起发的，要写“发你了”，不要写哪天前发、做好了再发", leak: false }));

// ---------- 表格 ----------

const wholePaper = (why: string): Problem => ({ sentence: null, why, leak: false });

function checkTable(paper: Paper, list: CheckList): Problem[] {
  const { table } = list;
  const sheet = paper.sheet;
  if (!table) return [];
  if (!sheet) return [wholePaper(`少了表格，要照《${table.title}》的列来做`)];

  const wrong = table.columns.filter((name, i) => sheet.columns[i] !== name);
  if (wrong.length || sheet.columns.length !== table.columns.length) {
    return [wholePaper(`表格的列要和原来的一样：${table.columns.join("、")}。${wrong.length ? `“${wrong[0]}”没有照抄` : "多了几列"}`)];
  }
  const known = [list.open, ...table.rows.flat(), ...table.columns].join("\n");
  const invented = sheet.rows.flat().filter(cell => cell.trim() && !bare(known).includes(bare(cell)) && coverage(cell, known) < 0.8);
  return [
    ...(sheet.rows.some(r => r.length !== sheet.columns.length) ? [wholePaper("表格每一行的格子数要和列数一样，没有内容的留空")] : []),
    ...invented.map(cell => ({ sentence: cell, why: "表格里这一格没有依据，没有就留空", leak: false })),
  ];
}

/** 最后交出去的表格，列一定和原来的一样，每行格子数也一样。模型改了名字的那一列对不上，就留空 */
export function fitTable(sheet: Paper["sheet"], table: Table | null): Paper["sheet"] {
  if (!sheet || !table) return null;
  const from = table.columns.map(name => sheet.columns.indexOf(name));
  return { ...sheet, columns: table.columns, rows: sheet.rows.map(row => from.map(i => row[i] ?? "")) };
}

// ---------- 改不掉的泄露，直接拿掉 ----------

/** 把这几句从稿子里删掉。表格里哪一行带着，就清空那一行 */
function cutOut<T extends Paper>(paper: T, bad: string[]): T {
  const cut = (text: string) => (bad.includes(text.trim()) ? "" : sentences(text).filter(s => !bad.includes(s.trim())).join("").trim());
  const cutRow = (cells: string[]) => (bad.some(s => cells.join(" ").includes(s)) ? cells.map(() => "") : cells);
  const sheet = paper.sheet && { ...paper.sheet, heading: cut(paper.sheet.heading), notice: cut(paper.sheet.notice), rows: paper.sheet.rows.map(cutRow) };
  return { ...paper, title: cut(paper.title), body: cut(paper.body), sheet };
}

/** 重写两次还带着不该看的内容，就由代码拿掉。宁可少一句，也不能漏出去 */
export function removeLeaks<T extends Paper>(paper: T, list: CheckList): T {
  let safe = paper;
  for (let i = 0; i < 3; i++) {
    const leaks = checkPaper(safe, list).filter(p => p.leak);
    if (!leaks.length) return safe;
    safe = cutOut(safe, leaks.map(p => p.sentence ?? ""));
  }
  return { ...paper, title: "", body: "", sheet: null };
}

/** 给使用者看的原因，同一句只说一次 */
export const describe = (problems: Problem[]): string[] =>
  unique(problems.map(p => (p.sentence ? `“${p.sentence.slice(0, 60)}”：${p.why}` : p.why)));
