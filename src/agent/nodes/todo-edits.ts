// 接上使用者自己的改动：她去掉的、改过的，重新整理以后还是那样。再排出这次要写哪几份。
import type { Draft, Fact, Todo } from "../../shared/types";
import { compareTime } from "../dates";
import { talksPrice } from "../../shared/money";
import type { Roster } from "../names";
import type { Table } from "../rules";
import type { Run } from "../run";
import { fingerprint, similarity, unique } from "../text";
import { findAgain } from "./changes";
import { nameOf, newNameOf } from "./tables";
import { type GivenTable, messageTo, person, type RawTodo, wordsOf } from "./todo-raw";
import { givenTable } from "./todo-check";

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

export const todoId = (run: Run, key: string) => `t${fingerprint(run.input.projectId, key).slice(0, 10)}`;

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

export function keepEdits(run: Run, now: Todo[], writes: RawTodo["write"][], around: Around): Omit<Plan, "headline"> {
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
