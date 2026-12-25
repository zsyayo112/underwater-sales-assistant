// 把数据变成给林可看的话。这里不写任何具体的人名和金额，换个项目也能用。
import type { PageState } from "@/src/shared/api";
import type { Draft, Fact, Material, MaterialKind, Person, RunStep, RunView, Todo } from "@/src/shared/types";
import { PRODUCT_ID } from "./shared-names";
import { describeDue, formatTime, toMs, type Urgency } from "./time";

export const KIND_NAMES: Record<MaterialKind, string> = {
  card: "项目卡", recording: "录音转写", note: "便签", chat: "聊天", sheet: "表格", image: "图片", document: "文件", other: "其他",
};

export const STEPS: { step: RunStep; name: string; doing: string }[] = [
  { step: "转文字", name: "转成文字", doing: "把图片和录音转成文字" },
  { step: "分项目", name: "分项目", doing: "看每份材料说的是哪个项目" },
  { step: "读", name: "读材料", doing: "读材料，记下谁说了什么" },
  { step: "合并", name: "对说法", doing: "把同一件事的几种说法放到一起比" },
  { step: "起草", name: "列事、写消息", doing: "列出要做的事，写消息" },
  { step: "检查", name: "检查", doing: "检查有没有写错、有没有对方不该看的" },
];

export const isWorking = (run: RunView | null) => run?.state === "排队" || run?.state === "在跑";

const stepNumber = (run: RunView) => STEPS.findIndex(({ step }) => step === run.step);

/** 写消息和检查是穿插着做的，报上来的进度会来回跳。页面上只往前走，不往回退 */
export function onlyForward(old: RunView | null, next: RunView): RunView {
  if (old?.id !== next.id || !isWorking(next) || stepNumber(next) >= stepNumber(old)) return next;
  return { ...next, step: old.step, done: old.done, total: old.total };
}

/** 再整理一遍的那个按钮上写什么：停下的接着做，没做成的再试，从没整理过的是"开始" */
export function startLabel({ run, lastRunAt }: PageState): string {
  if (run?.state === "停了") return "接着整理";
  if (run?.state === "出错") return "再试一次";
  return lastRunAt ? "重新整理" : "开始整理";
}

/** 后面还要接别的话时，先补上句号，不然两句会连成一句 */
export const endSentence = (text: string) => (/[。！？…”）]$/.test(text) ? text : `${text}。`);

// ---------- 要做的事 ----------

export type TodoGroup = "要做" | "在等" | "已解决" | "去掉的";

/** 前一步没了，就不算"在等"，要林可自己接上 */
export function groupOf(todo: Todo): TodoGroup {
  if (todo.removed) return "去掉的";
  return todo.state === "在等" && todo.missing ? "要做" : todo.state;
}

/** 这句话里提到这个人没有。写名字、写"某工"都算 */
export function mentions(text: string, name: string, people: Person[]): boolean {
  const aliases = people.find(person => person.name === name)?.aliases ?? [];
  return [name, ...aliases].some(call => text.includes(call));
}

/** 有准确时间的排前面，越早越靠前；其余保持助手给的顺序 */
export function sortTodos(todos: Todo[]): Todo[] {
  const rank = (todo: Todo) => (todo.due ? toMs(todo.due) : Number.POSITIVE_INFINITY);
  return todos.toSorted((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b)));
}

export interface Reminder {
  todo: Todo;
  urgency: Urgency | "该催";
  text: string;
}

/** 一打开就要提醒的：过期的、一天内到期的、说好的时间过了还没回的。自己要交的排在要催别人的前面 */
export function remindersOf(todos: Todo[], now: number): Reminder[] {
  const mine: Reminder[] = [];
  const theirs: Reminder[] = [];
  for (const todo of sortTodos(todos)) {
    if (!todo.due) continue;
    const { urgency, left } = describeDue(todo.due, now);
    const group = groupOf(todo);
    if (group === "要做" && urgency !== "还早") mine.push({ todo, urgency, text: left });
    if (group === "在等" && urgency === "过期") theirs.push({ todo, urgency: "该催", text: `该问${todo.waitingFor ?? "对方"}一声了` });
  }
  return [...mine, ...theirs];
}

// ---------- 哪个数不能再用 ----------

const AMOUNT = /\d[\d,.]*\s*(?:万元|万|千元|元|块)/;

/** 划掉的只有不能再用的数。整句话都划掉会看不清，"一"字更是直接没了 */
export const isDeadPrice = (fact: Fact) => fact.topic === "价格" && fact.status === "已过时";

export interface DeadNumber {
  amount: string;
  fact: Fact;
}

export function deadNumbers(facts: Fact[]): DeadNumber[] {
  const seen = new Map<string, DeadNumber>();
  for (const fact of facts) {
    if (!isDeadPrice(fact)) continue;
    const amount = fact.statement.match(AMOUNT)?.[0].replace("万元", "万");
    if (amount && !seen.has(amount)) seen.set(amount, { amount, fact });
  }
  return [...seen.values()];
}

// ---------- 项目情况：同一件事的现在和原来放在一行 ----------

export interface FactRow {
  now: Fact;
  before: Fact[];
}

export function factRows(facts: Fact[]): FactRow[] {
  const bySubject = new Map<string, Fact[]>();
  for (const fact of facts) bySubject.set(fact.subject, [...(bySubject.get(fact.subject) ?? []), fact]);
  return [...bySubject.values()].map(same => {
    const now = same.find(fact => fact.status === "有效") ?? same.find(fact => fact.status === "待确认") ?? same[0]!;
    return { now, before: same.filter(fact => fact !== now) };
  });
}

// ---------- 写好的内容 ----------

/** 助手一个字也没写出来 */
export const isUnwritten = (draft: Draft) => !draft.sheet && !draft.body.trim();
/** 没通过检查，她也还没改过。这时候最该点的是"改一改"，不是"复制" */
export const needsFix = (draft: Draft) => draft.status === "要林可看" && !draft.editedByUser;

/** 同一个人有两份时，把标题也写上才分得清 */
export function draftLabel(draft: Draft, all: Draft[]): string {
  if (draft.kind === "一页资料") return draft.title;
  const same = all.filter(other => other.kind === "消息" && other.to === draft.to);
  return same.length > 1 ? `给${draft.to}：${draft.title}` : `给${draft.to}`;
}

/**
 * 请人转交的那一页，要和哪条消息一起发。数据里没写，就看标题一样不一样、依据有几条相同。
 * 都对不上时返回 null，不猜：把给甲看的东西说成和给乙的报价一起发，会出大错。
 */
export function messageFor(page: Draft, all: Draft[]): Draft | null {
  if (!page.via) return null;
  const likeness = (one: Draft) => (one.title === page.title ? 100 : 0) + one.factIds.filter(id => page.factIds.includes(id)).length;
  const best = all.filter(one => one.kind === "消息" && one.to === page.via).toSorted((a, b) => likeness(b) - likeness(a))[0];
  return best && likeness(best) > 0 ? best : null;
}

/** 这一份是为哪件要做的事写的 */
export function todoOf(draft: Draft, { todos, drafts }: PageState): Todo | undefined {
  const message = messageFor(draft, drafts);
  return todos.find(todo => todo.draftId === draft.id) ?? todos.find(todo => message !== null && todo.draftId === message.id);
}

/** 那一页最上面的标题。助手没写时用这一份的名字，打印出来总得有个标题 */
export const headingOf = (draft: Draft) => draft.sheet?.heading.trim() || draft.title;

/** 复制出去的文字。表格用制表符隔开，粘贴到 Excel 里还是一格一格的 */
export function draftText(draft: Draft): string {
  if (!draft.sheet) return draft.body;
  const { notice, columns, rows } = draft.sheet;
  return [headingOf(draft), notice, draft.body, [columns, ...rows].map(row => row.join("\t")).join("\n")].filter(Boolean).join("\n\n");
}

// ---------- 问助手 ----------

/** 还没聊过时给几个能直接点的问题，从这个项目的内容里来 */
export function questionIdeas(facts: Fact[], todos: Todo[]): string[] {
  const dead = deadNumbers(facts)[0];
  const waiting = todos.find(todo => groupOf(todo) === "在等");
  return [
    dead ? `${dead.amount}还能用吗？` : null,
    waiting?.waitingFor ? `现在在等${waiting.waitingFor}什么？` : null,
    "哪些话不能跟客户说？",
  ].filter(idea => idea !== null);
}

// ---------- 原话从哪来 ----------

/** 别的项目的材料。里面有话说到这个项目，才会一起出现在这里 */
export const isFromElsewhere = (state: PageState, material: Material) => material.projectId !== null && material.projectId !== state.projectId;
export const projectName = (state: PageState, id: string | null) => state.projects.find(project => project.id === id)?.name ?? "别的项目";

export interface Source {
  title: string;
  /** 谁写的、什么时候的 */
  about: string;
  text: string;
}

/** 原话多半出自材料，也可能出自公司和产品说明。返回 null 说明那份材料已经没了 */
export function findSource(state: PageState, id: string): Source | null {
  if (id === PRODUCT_ID) return { title: "公司和产品说明", about: "", text: state.product };
  const material = state.materials.find(one => one.id === id);
  if (!material) return null;
  const from = isFromElsewhere(state, material) ? `（${projectName(state, material.projectId)}）` : "";
  const about = [material.by, material.time && formatTime(material.time), material.origin === "simulated" && "模拟的材料"];
  return { title: material.title + from, about: about.filter(Boolean).join("，"), text: material.text };
}

export const sourceTitle = (state: PageState, id: string) => findSource(state, id)?.title ?? "已经找不到的材料";
