"use client";
// 顶部：换项目、"现在"是什么时候、记忆、运行过程
import { useApp } from "./app-context";
import { formatTime, fromInput, latestOf, nowChoices, toInput, toIso } from "./time";
import { Button, FIELD, Menu, OPTION } from "./ui";
import { groupOf, sortTodos } from "./words";

export function TopBar() {
  const { open } = useApp();
  return (
    <header className="relative z-30 border-b border-line bg-wash lg:sticky lg:top-0 print:hidden">
      <div className="flex flex-wrap items-center gap-x-3 px-5 py-1 max-lg:justify-between lg:h-14 lg:flex-nowrap lg:gap-x-7 lg:px-[calc(3rem+var(--side))] lg:py-0">
        <div className="basis-full lg:mr-auto lg:min-w-0 lg:basis-auto"><ProjectMenu /></div>
        <div className="shrink-0"><NowMenu /></div>
        <button type="button" className="min-h-11 shrink-0 text-sm hover:text-main lg:text-base" onClick={() => open({ kind: "memory" })}>记忆</button>
        <button type="button" className="min-h-11 shrink-0 text-sm hover:text-main lg:text-base" onClick={() => open({ kind: "process" })}>运行过程</button>
      </div>
    </header>
  );
}

function ProjectMenu() {
  const { state, switchProject } = useApp();
  const current = state.projects.find(project => project.id === state.projectId);
  return (
    // 电脑上顶栏只有一行，名字太长就省略，展开以后能看到全名
    <Menu label={<span className="min-w-0 font-semibold lg:truncate">{current?.name ?? "选一个项目"}</span>}>
      {close => (
        <>
          {state.projects.map(project => (
            <button key={project.id} type="button" className={OPTION} aria-current={project.id === state.projectId} onClick={() => { close(); void switchProject(project.id); }}>
              <span className={project.id === state.projectId ? "font-semibold text-main" : ""}>{project.name}</span>
            </button>
          ))}
          <NewProject onDone={close} />
        </>
      )}
    </Menu>
  );
}

/** 有个名字就能建。建好切过去，顺手打开"加材料" */
function NewProject({ onDone }: { onDone(): void }) {
  const { addProject, open } = useApp();
  async function create(form: FormData) {
    const name = String(form.get("name")).trim();
    if (!name || !(await addProject(name))) return;
    onDone();
    open({ kind: "material", id: null });
  }
  return (
    <form action={create} className="mt-1 flex gap-2 border-t border-line px-3 pt-3 pb-2">
      <input name="name" required maxLength={50} autoComplete="off" aria-label="新项目的名字" placeholder="新项目的名字" className={`${FIELD} min-w-0 flex-1`} />
      <Button type="submit">新建</Button>
    </form>
  );
}

function NowMenu() {
  const { state, now, act } = useApp();
  const nextDue = sortTodos(state.todos).find(todo => todo.due?.includes("T") && groupOf(todo) === "要做")?.due ?? null;
  const choices = nowChoices(now, nextDue, latestOf(state.materials.map(material => material.time)));
  const label = <span className="text-sm lg:text-base" title="现在的时间，可以往后拨"><span className="sr-only">现在是 </span>{formatTime(toIso(now))}</span>;

  return (
    <Menu label={label} align="right">
      {close => {
        const set = (time: string | null) => { close(); return act(backend => backend.editSettings({ now: time })); };
        return (
          <>
            {choices.map(({ time, name }) => (
              <button key={name} type="button" className={OPTION} onClick={() => set(time)}>
                <span className="flex w-full justify-between gap-x-4">{name}<span className="text-soft">{formatTime(time)}</span></span>
              </button>
            ))}
            {state.nowIsSet && <button type="button" className={OPTION} onClick={() => set(null)}>真实时间</button>}
            <form
              className="mt-1 flex gap-2 border-t border-line px-3 pt-3 pb-2"
              onSubmit={event => {
                event.preventDefault();
                const time = fromInput(String(new FormData(event.currentTarget).get("time")));
                if (time) void set(time);
              }}
            >
              <input name="time" type="datetime-local" aria-label="自己选一个时间" defaultValue={toInput(toIso(now))} className={`${FIELD} min-w-0 flex-1`} />
              <Button type="submit">拨过去</Button>
            </form>
          </>
        );
      }}
    </Menu>
  );
}
