"use client";
// 要做的事：排第一的字最大，在等别人的排后面、字细一点。已解决的、去掉的收成一行
import { type ReactNode, useState } from "react";
import type { EditTodo } from "@/src/shared/api";
import type { Draft, Todo } from "@/src/shared/types";
import { useApp } from "./app-context";
import { describeDue, toIso } from "./time";
import { Button, Cross, FIELD, Folded, Phrases, Section, Tag, TwoLines, useWide } from "./ui";
import { groupOf, isHeldUp, isUnwritten, mentions, needsFix, sortTodos, stateBefore, todoOf } from "./words";

/** 改一条待办：先在页面上变，再存。没存上就变回原来的样子 */
function useEditTodo() {
  const { act, setState, setToast } = useApp();
  const show = (next: Todo) => setState(old => old && { ...old, todos: old.todos.map(one => (one.id === next.id ? next : one)) });
  return async (todo: Todo, patch: EditTodo) => {
    show({ ...todo, ...patch });
    // 先变回去，再由 act 去取最新的：断网时可能其实存上了，以取回来的为准
    return act(backend => backend.editTodo(todo.id, patch), problem => { show(todo); setToast({ text: problem }); });
  };
}

/** 先放最前面几件，其余的点了再看 */
const FIRST = 7;

export function Todos() {
  const { state } = useApp();
  const [all, setAll] = useState(false);
  const sorted = sortTodos(state.todos);
  const inGroup = (group: ReturnType<typeof groupOf>) => sorted.filter(todo => groupOf(todo) === group);
  const open = [...inGroup("要做"), ...inGroup("在等")];
  const solved = inGroup("已解决");
  const removed = inGroup("去掉的");
  const closed = [solved.length && `已解决 ${solved.length}`, removed.length && `去掉 ${removed.length}`].filter(Boolean);
  if (!state.lastRunAt) return null;
  return (
    <Section id="todos" title="要做的事">
      {!open.length && <p className="pb-3 text-soft">{solved.length ? "都做完了" : "没有要做的事"}</p>}
      <ul>{open.slice(0, all ? undefined : FIRST).map((todo, index) => <TodoRow key={todo.id} todo={todo} lead={index === 0 && groupOf(todo) === "要做"} />)}</ul>
      {!all && open.length > FIRST && <Button look="quiet" onClick={() => setAll(true)}>再看 {open.length - FIRST} 件</Button>}
      {closed.length > 0 && <Folded label={closed.join("，")}><ul>{[...solved, ...removed].map(todo => <TodoRow key={todo.id} todo={todo} />)}</ul></Folded>}
    </Section>
  );
}

/** 去掉的划一道线。标题是一截一截排的，要划在每一截上，划在外面不显示 */
const STRUCK = "*:line-through *:decoration-soft/60";

function TodoRow({ todo, lead = false }: { todo: Todo; lead?: boolean }) {
  const { state, draftId, open } = useApp();
  const edit = useEditTodo();
  const group = groupOf(todo);
  const closed = group === "已解决" || group === "去掉的";
  const draft = state.drafts.find(one => one.id === todo.draftId);
  // 右边正在看这件事的消息，或者要跟着消息一起发的那一页
  const shown = state.drafts.find(one => one.id === draftId);
  const active = !closed && shown !== undefined && todoOf(shown, state.todos)?.id === todo.id;
  const buttons = (
    <>
      {draft && !closed && <DraftButton draft={draft} lead={lead} />}
      {todo.factIds.length > 0 && !todo.removed && <Button look="quiet" onClick={() => open({ kind: "todo", id: todo.id })}>依据</Button>}
      {todo.removed && <Button look="quiet" onClick={() => edit(todo, { removed: false })}>恢复</Button>}
      {!closed && <RemoveTodo todo={todo} />}
    </>
  );
  return (
    <li className={`flex gap-x-3 border-t border-line first:border-t-0 lg:-ml-9 lg:gap-x-4 ${lead ? "py-4 lg:py-5" : "py-3.5"} ${active ? "joined border-transparent" : ""}`}>
      <Check todo={todo} />
      <div className="ledger min-w-0 flex-1 lg:items-baseline">
        <When todo={todo} />
        <div className="min-w-0">
          <h3 className={`text-balance ${lead ? "text-lg font-semibold tracking-[-0.015em] text-ink" : closed ? "text-base text-soft" : group === "在等" ? "text-base text-ink" : "text-base font-semibold text-ink"} ${todo.removed ? STRUCK : ""}`}>
            <Phrases text={todo.title} fit={lead ? 14 : 18} />
          </h3>
          {todo.to && !mentions(todo.title, todo.to, state.people) && <p className="mt-0.5 text-sm text-soft">找{todo.to}</p>}
          <div className={closed ? "mt-0.5 text-sm text-soft" : "mt-1 text-sm leading-relaxed text-soft"}><TwoLines text={todo.why} /></div>
          {draft && needsFix(draft) && !closed && <p className="mt-1"><Tag tone="soon">{isUnwritten(draft) ? "消息没写出来" : "消息没通过检查"}</Tag></p>}
          {todo.missing && !closed ? <Missing todo={todo}>{buttons}</Missing> : <Buttons>{buttons}</Buttons>}
        </div>
      </div>
    </li>
  );
}

const Buttons = ({ children }: { children: ReactNode }) => <div className="mt-1 flex flex-wrap items-center gap-x-4">{children}</div>;

/** 电脑上消息就在右边，点了换过去；手机上点了从下面升起 */
function DraftButton({ draft, lead }: { draft: Draft; lead: boolean }) {
  const { showDraft } = useApp();
  const name = draft.kind === "消息" ? "消息" : "资料";
  const strong = !useWide() && lead;
  return <Button look={strong ? "main" : "quiet"} className={strong ? "my-2" : ""} onClick={() => showDraft(draft.id)}>{strong && "看"}{name}</Button>;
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
    const who = todo.waitingFor ?? "对方";
    return (
      <div className="max-lg:mb-1 max-lg:flex max-lg:flex-wrap max-lg:items-center max-lg:gap-x-2 max-lg:gap-y-0.5">
        <p className="text-sm font-medium text-ink">{due?.urgency === "过期" ? <Tag tone="soon">该问{who}一声了</Tag> : `在等${who}`}</p>
        {due?.urgency === "快到期" && isHeldUp(todo) && <p><Tag tone="soon">{due.left}</Tag></p>}
        {due && <p className="text-sm text-soft tabular-nums lg:mt-0.5 lg:text-xs">{due.when}</p>}
        {todo.dueText && <p className="text-sm text-soft lg:mt-0.5 lg:text-xs"><Phrases text={todo.dueText} /></p>}
      </div>
    );
  }
  if (!due) return todo.dueText ? <p className="text-sm font-medium text-ink max-lg:mb-1"><Phrases text={todo.dueText} /></p> : nothing;
  if (due.urgency === "还早") return <p className="text-sm font-medium text-ink tabular-nums max-lg:mb-1">{due.when}</p>;
  return (
    <div className="max-lg:mb-1 max-lg:flex max-lg:flex-wrap max-lg:items-center max-lg:gap-x-2 max-lg:gap-y-0.5">
      <p><Tag tone={due.urgency === "过期" ? "late" : "soon"}>{due.left}</Tag></p>
      <p className="text-sm text-soft tabular-nums lg:mt-0.5 lg:text-xs">{due.when}</p>
    </div>
  );
}

/** 勾掉：事情做完了，或者已经等到了 */
function Check({ todo }: { todo: Todo }) {
  const { state, setToast } = useApp();
  const edit = useEditTodo();
  const done = todo.state === "已解决";
  if (todo.removed) return <span className="size-5 shrink-0" />;
  async function toggle() {
    const before = stateBefore(todo, state.todos);
    const saved = await edit(todo, { state: done ? before : "已解决" });
    if (saved && !done) setToast({ text: "勾掉了", button: { label: "恢复", press: () => edit(todo, { state: before }) } });
  }
  return (
    <label className="-mx-3 -my-2.5 flex size-11 shrink-0 items-center justify-center self-start">
      <input type="checkbox" className="peer sr-only" checked={done} onChange={toggle} aria-label={`${done ? "已经做完" : "做完了，勾掉"}：${todo.title}`} />
      <span className="flex size-5 items-center justify-center rounded-sm border-[1.5px] border-muted bg-paper text-transparent shadow-control transition-colors peer-checked:border-line peer-checked:bg-surface peer-checked:text-soft peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-main hover:border-main">
        <svg aria-hidden viewBox="0 0 16 16" className="size-3.5"><path d="m3 8.5 3.2 3.2L13 5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </span>
    </label>
  );
}

function RemoveTodo({ todo }: { todo: Todo }) {
  const { setToast } = useApp();
  const edit = useEditTodo();
  async function remove() {
    const saved = await edit(todo, { removed: true });
    if (saved) setToast({ text: "去掉了", button: { label: "恢复", press: () => edit(todo, { removed: false }) } });
  }
  return <Cross name={`去掉：${todo.title}`} className="-mr-3 ml-auto" onClick={remove} />;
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
      <p className="mt-1 text-sm text-ink"><Phrases text={todo.missing ?? ""} /></p>
      {filling ? (
        <form action={fill} className="mt-2.5 flex flex-wrap gap-2">
          <input name="text" autoFocus aria-label="把缺的写在这里" className={`${FIELD} min-w-0 basis-full lg:flex-1 lg:basis-52`} />
          <Button type="submit" look="main">补上</Button>
          <Button onClick={() => setFilling(false)}>取消</Button>
        </form>
      ) : (
        <Buttons>
          {before && <Button look="quiet" onClick={() => edit(before, { removed: false })}>恢复前一步</Button>}
          <Button look="quiet" onClick={() => setFilling(true)}>自己补上</Button>
          {children}
        </Buttons>
      )}
    </>
  );
}
