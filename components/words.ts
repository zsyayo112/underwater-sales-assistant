// 把数据变成给林可看的话。这里不写任何具体的人名和金额，换个项目也能用。
import { amounts, flat, STILL_OPEN } from "@/src/shared/money";
import type { PageState } from "@/src/shared/api";
import type { Draft, Fact, Material, MaterialKind, Person, RunStep, RunView, Todo } from "@/src/shared/types";
import { PRODUCT_ID } from "./shared-names";
import { describeDue, formatTime, toMs, type Urgency } from "./time";

export const KIND_NAMES: Record<MaterialKind, string> = {
  card: "项目卡", recording: "录音转写", note: "便签", chat: "聊天", sheet: "表格", image: "图片", document: "文件", other: "其他",
};

export const STEPS: { step: RunStep; name: string }[] = [
  { step: "转文字", name: "转成文字" },
  { step: "分项目", name: "分项目" },
  { step: "读", name: "读材料" },
  { step: "合并", name: "对说法" },
  { step: "起草", name: "写消息" },
  { step: "检查", name: "检查" },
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

/** 只有一份没读成，最上面那一条又正好在说它：原因写在那里，材料那一栏就不再写 */
export function failedAlone({ run, isStale }: PageState): RunView["failed"][number] | null {
  return run?.state === "完成" && !isStale && run.failed.length === 1 ? run.failed[0]! : null;
}

// ---------- 要做的事 ----------

export type TodoGroup = "要做" | "在等" | "已解决" | "去掉的";

/** 前一步没了，就不算"在等"，要林可自己接上 */
export function groupOf(todo: Todo): TodoGroup {
  if (todo.removed) return "去掉的";
  return todo.state === "在等" && todo.missing ? "要做" : todo.state;
}

/** 勾掉以后点恢复，存成什么。等的都到了才轮到的那种，存的还是"在等"：前一条取消勾选，它才会跟着变回去 */
export function stateBefore({ state, waitingFor, after = [] }: Todo, todos: Todo[]): Todo["state"] {
  if (state === "已解决") return waitingFor ? "在等" : "要做";
  const isReleased = waitingFor && after.length > 0 && after.every(key => todos.some(one => one.key === key && one.state === "已解决"));
  return isReleased ? "在等" : state;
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

/** 等到了还有她自己要交的，期限就是她的，快到了得早点说；只是等人回话的，那是人家说好的时间，过了才催 */
export const isHeldUp = (todo: Todo) => groupOf(todo) === "在等" && (todo.after?.length ?? 0) > 0;

export interface Reminder {
  todo: Todo;
  urgency: Urgency | "该催";
  text: string;
}

/** 一打开就要提醒的：过期的、一天内到期的、快到期了还卡在别人那里的、说好的时间过了还没回的。自己要交的排在要催别人的前面 */
export function remindersOf(todos: Todo[], now: number): Reminder[] {
  const mine: Reminder[] = [];
  const theirs: Reminder[] = [];
  for (const todo of sortTodos(todos)) {
    if (!todo.due) continue;
    const { urgency, left } = describeDue(todo.due, now);
    const group = groupOf(todo);
    if (group === "要做" && urgency !== "还早") mine.push({ todo, urgency, text: left });
    if (isHeldUp(todo) && urgency === "快到期") mine.push({ todo, urgency, text: `${left}，还在等${todo.waitingFor ?? "对方"}` });
    if (group === "在等" && urgency === "过期") theirs.push({ todo, urgency: "该催", text: `该问${todo.waitingFor ?? "对方"}一声了` });
  }
  return [...mine, ...theirs];
}

// ---------- 哪个数不能再用 ----------

export const isDeadPrice = (fact: Fact) => fact.topic === "价格" && fact.status === "已过时";

export interface DeadNumber {
  amount: string;
  yuan: number;
  fact: Fact;
}

/** 同一个数有好几种写法："6 万 8""6.8 万元"。认数用流程里那一套，两边说的才是同一个数 */
export function deadNumbers(facts: Fact[]): DeadNumber[] {
  // 后来又有人定了同一个数，它就能用了
  const usable = new Set(facts.filter(fact => fact.topic === "价格" && fact.status === "有效" && !STILL_OPEN.test(fact.statement)).flatMap(fact => amounts(fact.statement).map(({ yuan }) => yuan)));
  const seen = new Map<number, DeadNumber>();
  for (const fact of facts.filter(isDeadPrice)) {
    const yuan = amounts(fact.statement).find(amount => amount.yuan !== null)?.yuan;
    if (yuan && !usable.has(yuan) && !seen.has(yuan)) seen.set(yuan, { amount: yuan < 10_000 ? `${yuan} 元` : `${yuan / 10_000} 万`, yuan, fact });
  }
  return [...seen.values()];
}

/** 把一句话在金额前后切开。yuan 是这一段说的是多少钱，说不出准数是 null；不是金额的那几段没有 yuan */
export function cutAtAmounts(text: string): { text: string; yuan?: number | null }[] {
  const found = new Map(amounts(text).map(({ raw, yuan }) => [raw, yuan]));
  if (!found.size) return [{ text }];
  // 认数的时候去掉了空格，回来找的时候空格可有可无。长的放前面，不然"6 万 8"会先被"6 万"切掉一半
  const loose = [...found.keys()].toSorted((a, b) => b.length - a.length).map(raw => [...raw].map(char => char.replace(/[.*+?^${}()|[\]\\]/, "\\$&")).join("\\s*"));
  return text.split(new RegExp(`(${loose.join("|")})`, "i")).map((part, index) => (index % 2 ? { text: part, yuan: found.get(flat(part)) ?? null } : { text: part }));
}

// ---------- 项目情况：同一件事的现在和原来放在一行 ----------

export interface FactRow {
  subject: string;
  /** 现在的说法。只剩过时的说法时是 null */
  now: Fact | null;
  /** 另外还没定的说法。可能比现在的更新，不能写成"原来" */
  unsure: Fact[];
  /** 不能再用的 */
  before: Fact[];
}

export function factRows(facts: Fact[]): FactRow[] {
  const bySubject = new Map<string, Fact[]>();
  for (const fact of facts) bySubject.set(fact.subject, [...(bySubject.get(fact.subject) ?? []), fact]);
  return [...bySubject].map(([subject, same]) => {
    const now = same.find(fact => fact.status === "有效") ?? same.find(fact => fact.status === "待确认") ?? null;
    const rest = same.filter(fact => fact !== now);
    return { subject, now, unsure: rest.filter(fact => fact.status !== "已过时"), before: rest.filter(fact => fact.status === "已过时") };
  });
}

// ---------- 写好的内容 ----------

/** 助手一个字也没写出来 */
export const isUnwritten = (draft: Draft) => !draft.sheet && !draft.body.trim();
/** 没通过检查，她也还没改过。这时候最该点的是"改一改"，不是"复制" */
export const needsFix = (draft: Draft) => draft.status === "要林可看" && !draft.editedByUser;

/** 给谁的。同一个人有两份时，把标题也写上才分得清 */
export function draftLabel(draft: Draft, all: Draft[]): string {
  const who = draft.via ? `给${draft.to}，${draft.via}转交` : `给${draft.to}`;
  const same = all.filter(other => other.to === draft.to && other.via === draft.via);
  return same.length > 1 ? `${who}：${draft.title}` : who;
}

/** 这一份是为哪件要做的事写的。附件跟着和它一起发的那条消息走 */
export const todoOf = (draft: Draft, todos: Todo[]): Todo | undefined =>
  todos.find(todo => todo.draftId === draft.id) ?? todos.find(todo => todo.draftId !== null && todo.draftId === draft.sendWith);

/** 那一页最上面的标题。助手没写时用这一份的名字，打印出来总得有个标题 */
export const headingOf = (draft: Draft) => draft.sheet?.heading.trim() || draft.title;

/** 复制出去的文字。表格用制表符隔开，粘贴到 Excel 里还是一格一格的 */
export function draftText(draft: Draft): string {
  if (!draft.sheet) return draft.body;
  const { notice, columns, rows } = draft.sheet;
  return [headingOf(draft), notice, draft.body, [columns, ...rows].map(row => row.join("\t")).join("\n")].filter(Boolean).join("\n\n");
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
