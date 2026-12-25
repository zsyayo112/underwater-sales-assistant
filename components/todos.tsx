"use client";
// 要做的事：排第一的字最大。分成要做、在等对方、已解决、去掉的
import { type ReactNode, useState } from "react";
import type { EditTodo } from "@/src/shared/api";
import type { Draft, Todo } from "@/src/shared/types";
import { useApp } from "./app-context";
import { describeDue, toIso } from "./time";
import { Button, FIELD, Phrases, Section, Tag, useWide } from "./ui";
import { groupOf, isUnwritten, mentions, sortTodos, todoOf } from "./words";

/** 改一条待办：先在页面上变，再存。没存上就变回原来的样子 */
function useEditTodo() {
  const { act, setState } = useApp();
  const show = (next: Todo) => setState(old => old && { ...old, todos: old.todos.map(one => (one.id === next.id ? next : one)) });
  return async (todo: Todo, patch: EditTodo) => {
    show({ ...todo, ...patch });
    const saved = await act(backend => backend.editTodo(todo.id, patch));
    if (!saved) show(todo);
    return saved;
  };
}

export function Todos() {
  const { state } = useApp();
  const sorted = sortTodos(state.todos);
  const inGroup = (group: ReturnType<typeof groupOf>) => sorted.filter(todo => groupOf(todo) === group);
  const doing = inGroup("要做");
  const waiting = inGroup("在等");
  const solved = inGroup("已解决");
  const removed = inGroup("去掉的");
  if (!state.lastRunAt) return null;
  return (
    <Section id="todos" title="要做的事" count={`${doing.length} 件`}>
      {!doing.length && <p className="text-soft">{nothingToDo(waiting.length, solved.length)}</p>}
      <List todos={doing} first={6} lead />
      {waiting.length > 0 && <Group title="在等对方" todos={waiting} />}
      {solved.length > 0 && <Group title="已解决" todos={solved} />}
      {removed.length > 0 && <Group title="去掉的" todos={removed} />}
    </Section>
  );
}

/** 一件要做的都没有时，说清楚是在等别人、都做完了，还是材料里本来就没有 */
function nothingToDo(waiting: number, solved: number): string {
  if (waiting) return "你这边没有要做的，都在等对方。";
  return `${solved ? "都做完了" : "这些材料里没有要你做的事"}。有新消息就加进材料，再整理一遍。`;
}

function Group({ title, todos }: { title: string; todos: Todo[] }) {
  return (
    <>
      <h3 className="mt-8 mb-1 font-semibold text-soft">{title} <span className="font-normal">{todos.length} 件</span></h3>
      <List todos={todos} first={3} />
    </>
  );
}

/** 先放最前面几件，其余的点了再看。lead 表示第一件字最大 */
function List({ todos, first, lead = false }: { todos: Todo[]; first: number; lead?: boolean }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul>{todos.slice(0, all ? undefined : first).map((todo, index) => <TodoRow key={todo.id} todo={todo} lead={lead && index === 0} />)}</ul>
      {!all && todos.length > first && <Button look="quiet" onClick={() => setAll(true)}>再看 {todos.length - first} 件</Button>}
    </>
  );
}

function TodoRow({ todo, lead = false }: { todo: Todo; lead?: boolean }) {
  const { state, draftId, open } = useApp();
  const edit = useEditTodo();
  const group = groupOf(todo);
  const closed = group === "已解决" || group === "去掉的";
  const draft = state.drafts.find(one => one.id === todo.draftId);
  // 右边正在看这件事的消息，或者要跟着消息一起发的那一页
  const shown = state.drafts.find(one => one.id === draftId);
  const active = !closed && shown !== undefined && todoOf(shown, state)?.id === todo.id;
  const buttons = (
    <>
      {draft && !closed && <DraftButton draft={draft} lead={lead} />}
      {todo.factIds.length > 0 && group !== "去掉的" && <Button look="quiet" onClick={() => open({ kind: "todo", id: todo.id })}>看依据</Button>}
      {closed
        ? <Button look="quiet" onClick={() => edit(todo, group === "去掉的" ? { removed: false } : { state: stateBefore(todo) })}>恢复</Button>
        : <RemoveTodo todo={todo} />}
    </>
  );
  return (
    <li className={`flex gap-x-3 border-t border-line first:border-t-0 lg:-ml-9 ${lead ? "py-3 lg:py-5" : "py-4"} ${active ? "joined border-transparent" : ""}`}>
      <Check todo={todo} />
      <div className="ledger min-w-0 flex-1">
        <When todo={todo} />
        <div className="min-w-0">
          <h4 className={`text-balance ${lead ? "text-xl font-semibold" : closed ? "text-soft" : "font-semibold"} ${group === "去掉的" ? "line-through" : ""}`}>
            <Phrases text={todo.title} fit={lead ? 14 : 18} />
          </h4>
          {todo.to && !mentions(todo.title, todo.to, state.people) && <p className="text-sm text-soft">对方：{todo.to}</p>}
          {/* 手机上先看两行，"看消息"才不会被挤到屏幕外面。全文在"看依据"里 */}
          <p className={closed ? "text-sm text-soft" : "mt-0.5 text-soft max-lg:line-clamp-2"}><Phrases text={todo.why} /></p>
          {draft?.status === "要林可看" && !closed && <DraftProblem draft={draft} />}
          {todo.missing && !closed ? <Missing todo={todo}>{buttons}</Missing> : <Buttons>{buttons}</Buttons>}
        </div>
      </div>
    </li>
  );
}

const Buttons = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-x-5">{children}</div>;

const DraftProblem = ({ draft }: { draft: Draft }) => (
  <p className="mt-1">{isUnwritten(draft) ? <><Tag tone="soon">消息没写出来</Tag> 要你自己写。</> : <><Tag tone="soon">消息没通过检查</Tag> 看过再发。</>}</p>
);

/** 勾掉之前在等人的，恢复以后还是在等人 */
const stateBefore = (todo: Todo) => (todo.waitingFor ? "在等" : "要做");

/** 电脑上消息就在右边，点了换过去；手机上点了从下面升起 */
function DraftButton({ draft, lead }: { draft: Draft; lead: boolean }) {
  const { draftId, showDraft } = useApp();
  const wide = useWide();
  const name = draft.kind === "消息" ? "消息" : "这一页";
  if (wide && draft.id === draftId) return <span className="text-soft">{name}在右边</span>;
  const strong = lead && !wide;
  return <Button look={strong ? "main" : "quiet"} className={strong ? "my-2" : ""} onClick={() => showDraft(draft.id)}>看{name}</Button>;
}

/** 左边那一栏：什么时候，或者在等谁 */
function When({ todo }: { todo: Todo }) {
  const { now } = useApp();
  const group = groupOf(todo);
  // 没什么可写时也占住位置，右边的字才对得齐
  const nothing = <span className="max-lg:hidden" />;
  if (group === "已解决" || group === "去掉的") return nothing;
  if (todo.missing) return <p className="max-lg:mb-1"><Tag tone="soon">接不上了</Tag></p>;
  const due = todo.due ? describeDue(todo.due, now) : null;
  if (group === "在等") {
    const late = due?.urgency === "过期";
    return (
      <div className="max-lg:mb-1">
        <p className="font-semibold">{late ? <Tag tone="soon">该问{todo.waitingFor}一声了</Tag> : `在等${todo.waitingFor ?? "对方"}`}</p>
        {todo.dueText && <p className="text-sm text-soft"><Phrases text={todo.dueText} /></p>}
      </div>
    );
  }
  if (!due) return todo.dueText ? <p className="font-semibold max-lg:text-sm"><Phrases text={todo.dueText} /></p> : nothing;
  const urgent = due.urgency !== "还早";
  return (
    <div className="max-lg:mb-1 max-lg:flex max-lg:flex-wrap max-lg:items-center max-lg:gap-x-2">
      <p className={`font-semibold ${urgent ? "lg:order-2" : ""}`}>{urgent ? <Tag tone={due.urgency === "过期" ? "late" : "soon"}>{due.left}</Tag> : due.when}</p>
      <p className="text-sm text-soft">{urgent ? `${due.urgency === "过期" ? "原定" : ""}${due.when}` : due.left}</p>
    </div>
  );
}

/** 勾掉：事情做完了，或者已经等到了 */
function Check({ todo }: { todo: Todo }) {
  const { setToast } = useApp();
  const edit = useEditTodo();
  const done = todo.state === "已解决";
  if (todo.removed) return <span className="size-6 shrink-0" />;
  async function toggle() {
    const before = todo.state;
    const saved = await edit(todo, { state: done ? stateBefore(todo) : "已解决" });
    if (saved && !done) setToast({ text: `勾掉了“${todo.title}”。`, button: { label: "恢复", press: () => edit(todo, { state: before }) } });
  }
  return (
    <label className="-m-2.5 flex size-11 shrink-0 items-center justify-center self-start">
      <input type="checkbox" className="peer sr-only" checked={done} onChange={toggle} aria-label={`${done ? "已经做完" : "做完了，勾掉"}：${todo.title}`} />
      <span className="flex size-6 items-center justify-center rounded-md border-2 border-soft bg-paper text-transparent peer-checked:border-line peer-checked:text-soft peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-main hover:border-main">
        <svg aria-hidden viewBox="0 0 16 16" className="size-4"><path d="m3 8.5 3.2 3.2L13 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </span>
    </label>
  );
}

function RemoveTodo({ todo }: { todo: Todo }) {
  const { setToast } = useApp();
  const edit = useEditTodo();
  async function remove() {
    const saved = await edit(todo, { removed: true });
    if (saved) setToast({ text: `去掉了“${todo.title}”，再整理也不会自己冒出来。`, button: { label: "恢复", press: () => edit(todo, { removed: false }) } });
  }
  return <Button look="faint" className="ml-auto" onClick={remove}>去掉</Button>;
}

/** 前一步去掉以后，这一步缺了东西：自己补上，或者把前一步恢复 */
function Missing({ todo, children }: { todo: Todo; children: ReactNode }) {
  const { state, act } = useApp();
  const edit = useEditTodo();
  const [filling, setFilling] = useState(false);
  const before = state.todos.find(one => one.removed && one.state !== "已解决" && todo.after?.includes(one.key));

  async function fill(form: FormData) {
    const text = String(form.get("text")).trim();
    if (!text) return;
    // 补上的话也是一份材料，以后才查得到这个数是哪来的
    const input = { projectId: todo.projectId, kind: "note" as const, title: `补充：${todo.title}`.slice(0, 100), time: toIso(Date.parse(state.now)), by: "林可", text };
    const saved = await act(async backend => {
      await backend.addMaterial(input);
      return backend.editTodo(todo.id, { missing: null, state: "要做" });
    });
    if (saved) setFilling(false);
  }

  return (
    <>
      <p className="mt-0.5"><Phrases text={todo.missing ?? ""} /></p>
      {filling ? (
        <form action={fill} className="mt-2 flex flex-wrap gap-2">
          <input name="text" autoFocus aria-label="把缺的写在这里" placeholder="把缺的写在这里" className={`${FIELD} min-w-0 flex-1 basis-52`} />
          <Button type="submit" look="main">补上</Button>
          <Button onClick={() => setFilling(false)}>先不补</Button>
        </form>
      ) : (
        <Buttons>
          {before && <Button look="quiet" onClick={() => edit(before, { removed: false })}>恢复前一步</Button>}
          <Button look="quiet" onClick={() => setFilling(true)}>我来补上</Button>
          {children}
        </Buttons>
      )}
    </>
  );
}
