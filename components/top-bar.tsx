"use client";
// 顶部：换项目、"现在"是什么时候、助手记住了什么、运行过程
import { useApp } from "./app-context";
import { formatTime, fromInput, latestOf, nowChoices, toInput, toIso } from "./time";
import { Button, FIELD, Menu, OPTION } from "./ui";
import { groupOf, sortTodos } from "./words";

export function TopBar() {
  const { open } = useApp();
  return (
    <header className="relative z-30 border-b border-line bg-wash lg:sticky lg:top-0 print:hidden">
      <div className="flex flex-wrap items-center gap-x-3 px-5 py-1 max-lg:justify-between lg:h-14 lg:flex-nowrap lg:gap-x-7 lg:px-[calc(3rem+var(--side))] lg:py-0">
        <span className="hidden shrink-0 text-soft xl:inline">林可的跟进助手</span>
        <div className="basis-full lg:mr-auto lg:min-w-0 lg:basis-auto"><ProjectMenu /></div>
        <div className="shrink-0"><NowMenu /></div>
        <button type="button" className="min-h-11 shrink-0 text-sm hover:text-main lg:text-base" onClick={() => open({ kind: "memory" })}>
          <span className="max-lg:hidden">助手</span>记住了什么
        </button>
        <button type="button" className="min-h-11 shrink-0 text-sm hover:text-main lg:text-base" onClick={() => open({ kind: "process" })}>运行过程</button>
      </div>
    </header>
  );
}

function ProjectMenu() {
  const { state, switchProject } = useApp();
  const current = state.projects.find(project => project.id === state.projectId);
  const label = (
    // 电脑上顶栏只有一行，名字太长就省略，展开以后能看到全名
    <span className="flex min-w-0 items-baseline gap-x-2 max-lg:flex-wrap">
      <span className="font-semibold lg:truncate">{current?.name ?? "选一个项目"}</span>
      <span className="shrink-0 text-sm text-soft">换项目或新建</span>
    </span>
  );
  return (
    <Menu label={label}>
      {close => (
        <>
          {state.projects.map(project => (
            <button key={project.id} type="button" className={OPTION} aria-current={project.id === state.projectId} onClick={() => { close(); void switchProject(project.id); }}>
              <span className={project.id === state.projectId ? "font-semibold text-main" : ""}>{project.name}</span>
              <span className="text-sm text-soft">{[project.code, project.id === state.projectId && "正在看"].filter(Boolean).join(" · ")}</span>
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
    <form action={create} className="mt-1 border-t border-line px-3 pt-3 pb-2">
      <label htmlFor="new-project" className="font-semibold">新建项目</label>
      <p className="text-sm text-soft">放进自己的材料试试，不会影响上面几个。</p>
      <div className="mt-2 flex gap-2">
        <input id="new-project" name="name" required maxLength={50} autoComplete="off" placeholder="项目叫什么" className={`${FIELD} min-w-0 flex-1`} />
        <Button type="submit">新建</Button>
      </div>
    </form>
  );
}

function NowMenu() {
  const { state, now, act } = useApp();
  const next = sortTodos(state.todos).find(todo => todo.due?.includes("T") && groupOf(todo) === "要做");
  const lastMaterial = latestOf(state.materials.map(material => material.time));
  const choices = nowChoices(now, next?.due ? { time: next.due, title: next.title } : null, lastMaterial);
  const label = <span className="text-sm lg:text-base">现在是 {formatTime(toIso(now))}<span className="sr-only">，点开可以往后拨</span></span>;

  return (
    <Menu label={label} align="right">
      {close => {
        const set = (time: string | null) => { close(); return act(backend => backend.editSettings({ now: time })); };
        return (
          <>
            <p className="px-3 pt-2 pb-1 text-sm text-soft">把“现在”往后拨，看看到时候页面会提醒什么。</p>
            {choices.map(choice => (
              <button key={choice.time} type="button" className={OPTION} onClick={() => set(choice.time)}>
                <span className="font-semibold">{formatTime(choice.time)}</span>
                <span className="text-sm text-soft">{choice.why}</span>
              </button>
            ))}
            {state.nowIsSet && <button type="button" className={OPTION} onClick={() => set(null)}>用真实时间</button>}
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
