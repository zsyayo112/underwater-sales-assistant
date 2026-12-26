// 比变化：和上次比，哪件事变了、原来怎么说、现在怎么说、为什么。用代码比，不问模型。
import type { Change, Fact, Material, Todo } from "../../shared/types";
import { showTime } from "../dates";
import type { Run } from "../run";
import { fingerprint, orElse, similarity } from "../text";

type Diff = Omit<Change, "id" | "projectId" | "runId" | "at">;

const isLive = (f: Fact) => f.status === "有效";

/** 换了一条记录、但说的还是原来那句话，不算变 */
const sameThing = (a: Fact, b: Fact) =>
  a.id === b.id || similarity(a.statement, b.statement) >= 0.8 || a.quotes.some(x => b.quotes.some(y => x.materialId === y.materialId && x.text === y.text));

/** 上次的一条记录，这次是哪一条。并进别的记录以后编号会变，要靠原话和说法来认；真的没有了是 undefined */
export function findAgain(run: Run, facts: Fact[], id: string): Fact | undefined {
  const old = run.input.previous.facts.find(f => f.id === id);
  return old ? sameAsBefore(facts, old) : facts.find(f => f.id === id);
}

export const sameAsBefore = (facts: Fact[], old: Fact) =>
  facts.find(f => f.id === old.id) ?? facts.find(f => isLive(f) && f.topic === old.topic && sameThing(f, old));

/** 顺着"被谁取代"找到现在算数的那条 */
function successor(facts: Fact[], from: Fact): Fact | undefined {
  let now: Fact | undefined = from;
  for (let i = 0; now && !isLive(now) && i < 50; i++) now = facts.find(f => f.id === now!.replacedBy);
  return now;
}

const UNDECIDED = "还没定，要你确认";

/** 上次算数的，这次怎么样了 */
function whatHappened(old: Fact, facts: Fact[], materials: Material[]): Diff | null {
  const byId = facts.find(f => f.id === old.id);
  if (byId ? isLive(byId) && similarity(byId.statement, old.statement) >= 0.8 : facts.some(f => isLive(f) && sameThing(f, old))) return null;
  // 并进别的记录以后编号会变。话还在、只是不算数了，不能说成"没有这句话了"
  const same = byId ?? facts.find(f => sameThing(f, old));
  const base = { subject: old.subject, before: old.statement };
  if (!same) {
    const gone = !old.quotes.some(q => materials.some(m => m.id === q.materialId));
    return { ...base, kind: "撤掉", after: null, why: gone ? "依据的那份材料去掉了" : "材料改过以后，没有这句话了", factIds: [] };
  }
  if (same.status === "待确认") return { ...base, kind: "变了", after: UNDECIDED, why: orElse(same.reason, "两边说法不一样"), factIds: [same.id] };
  const now = successor(facts, same);
  return { ...base, kind: "变了", after: now?.statement ?? null, why: orElse(same.reason, "后来有了新的说法"), factIds: [...(now ? [now.id] : []), same.id] };
}

/** 这次才算数的：是新来的，还是原来的说法又回来了 */
function whereFrom(now: Fact, before: Fact[], materials: Material[]): Diff {
  const base = { subject: now.subject, after: now.statement, factIds: [now.id] };
  const old = before.find(f => f.id === now.id);
  if (old?.status === "已过时") {
    return { ...base, kind: "恢复", before: successor(before, old)?.statement ?? null, why: "取代它的说法没有了，原来的说法又算数了" };
  }
  if (old) return { ...base, kind: "变了", before: "还没定", why: "现在分清了" };
  const title = materials.find(m => m.id === now.quotes[0]!.materialId)?.title;
  return { ...base, kind: "新增", before: null, why: `${now.who ?? "材料里"}说的${title ? `，见《${title}》` : ""}` };
}

/** 上次没有、这次才要她定的。不说的话，加了一份拿不准的材料，页面上像是白加了 */
function newDoubts(before: Fact[], facts: Fact[], told: Diff[]): Diff[] {
  // 两边打架时，原来那条已经说了"还没定"，另一边就不再说一遍
  const said = new Set(told.filter(d => d.after === UNDECIDED).flatMap(d => d.factIds));
  const subjects = new Set(facts.filter(f => said.has(f.id)).map(f => f.subject));
  const old = before.filter(f => f.status === "待确认");
  return facts.filter(f => f.status === "待确认" && !subjects.has(f.subject) && !old.some(b => sameThing(b, f)))
    .map(f => ({ kind: "新增", subject: f.subject, before: null, after: UNDECIDED, why: orElse(f.reason, "拿不准，请你看一下"), factIds: [f.id] }));
}

function compareFacts(before: Fact[], facts: Fact[], materials: Material[]): Diff[] {
  const gone = before.filter(isLive).map(f => whatHappened(f, facts, materials)).filter(d => d !== null);
  const explained = new Set(gone.flatMap(d => (d.kind === "变了" ? d.factIds : [])));
  // 编号没变的先挑出来：几千条记录两两去比像不像，会很慢
  const stillLive = new Set(before.filter(isLive).map(f => f.id));
  const fresh = facts.filter(f => isLive(f) && !stillLive.has(f.id) && !explained.has(f.id) && !before.some(b => isLive(b) && sameThing(b, f))).map(f => whereFrom(f, before, materials));
  // "撤掉新说法"和"恢复旧说法"是同一件事，只说一次
  const restored = new Set(fresh.filter(d => d.kind === "恢复").map(d => d.before));
  return [...gone.filter(d => !(d.kind === "撤掉" && restored.has(d.before))), ...fresh, ...newDoubts(before, facts, gone)];
}

const describeTodo = (t: Todo) => `${t.state}：${t.title}${t.due ? `（${showTime(t.due)}）` : ""}`;

/** 模型没写为什么时，由代码说：先看它依据的结论有没有变，没变就说是待办自己哪里变了 */
function whyChanged(old: Todo, t: Todo, facts: Diff[]): string {
  const basis = facts.find(d => d.factIds.some(id => t.factIds.includes(id)));
  if (basis) return `依据的那条结论变了：${basis.subject}。${basis.why}`;
  if (old.state === t.state) return "期限和上次说的不一样了";
  return t.state === "在等" ? `要等${t.waitingFor ?? "对方"}先有答复` : t.state === "已解决" ? "已经有结果了" : "现在可以动手了";
}

/** 待办只说状态和期限的变化。新冒出来的待办，页面上本来就看得到 */
function compareTodos(before: Todo[], todos: Todo[], facts: Diff[]): Diff[] {
  return todos.flatMap((t): Diff[] => {
    const old = before.find(b => b.key === t.key);
    if (!old || t.removed || old.removed || (old.state === t.state && old.due === t.due)) return [];
    return [{ kind: "变了", subject: `待办：${t.key.split("|")[0]}`, before: describeTodo(old), after: describeTodo(t), why: orElse(t.why, whyChanged(old, t, facts)), factIds: t.factIds }];
  });
}

/** 第一次整理没有"上次"，不算变化 */
export function compare(run: Run, facts: Fact[], todos: Todo[], materials: Material[]): Change[] {
  const { previous, projectId, runId, now } = run.input;
  const mine = <T extends { projectId: string }>(list: T[]) => list.filter(x => x.projectId === projectId);
  const before = mine(previous.facts);
  if (!before.length) return [];
  const changed = compareFacts(before, facts, materials);
  return [...changed, ...compareTodos(mine(previous.todos), todos, changed)]
    .map((d, i) => ({ id: `c${fingerprint(runId, i, d.subject).slice(0, 10)}`, projectId, runId, at: now, ...d }));
}
