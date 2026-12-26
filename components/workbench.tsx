"use client";
// 整个页面。左边从上到下：最急的事、这次变了什么、要做的事、项目情况、材料；右边一直是写好的消息
import { useCallback, useState } from "react";
import { type App, AppContext, type PanelView, useApp } from "./app-context";
import { AskBox, AskSection } from "./ask-box";
import { chatNews } from "./ask-words";
import { Changes } from "./changes";
import { Drafts } from "./drafts";
import { Facts } from "./facts";
import { Footer } from "./footer";
import { useFrame } from "./frame";
import { Headline } from "./headline";
import { Materials } from "./materials";
import { Panel } from "./panel";
import { RunStrip, useNextButton } from "./run-strip";
import { PrintPage } from "./sheet";
import { ToastBar } from "./toast";
import { Todos } from "./todos";
import { TopBar } from "./top-bar";
import { Button, useWide } from "./ui";
import { useAssistant } from "./use-assistant";
import { groupOf, sortTodos } from "./words";

export function Workbench({ demo, scenario, project }: { demo: boolean; scenario: string | null; project: string | null }) {
  const { state, ...assistant } = useAssistant(demo, scenario, project);
  const [panels, setPanels] = useState<PanelView[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const wide = useWide();
  const close = useCallback(() => setPanels([]), []);
  useFrame();

  if (!state) return <Opening problem={assistant.loadError} onRetry={assistant.retry} />;

  // 没点过哪一份时，先放最急那件事的消息
  const drafts = state.drafts;
  const first = sortTodos(state.todos).find(todo => groupOf(todo) === "要做" && drafts.some(draft => draft.id === todo.draftId))?.draftId;
  const draftId = drafts.find(draft => draft.id === picked)?.id ?? first ?? drafts[0]?.id ?? null;

  const app: App = {
    ...assistant,
    state,
    draftId,
    pickDraft: setPicked,
    showDraft: id => { setPicked(id); setPanels(wide ? [] : [{ kind: "draft" }]); },
    open: view => setPanels([view]),
    openNext: view => setPanels(old => [...old, view]),
    back: () => setPanels(old => old.slice(0, -1)),
    close,
    switchProject: id => { setPanels([]); setPicked(null); return assistant.switchProject(id); },
  };
  const view = panels.at(-1);
  // 还没有结果时，右边没东西可放，就不画出来；打开加材料、看原文时才有
  const hasAside = state.lastRunAt !== null || view !== undefined;

  return (
    <AppContext value={app}>
      <TopBar />
      <main key={state.projectId} className="max-lg:pb-[calc(5rem+var(--covered))] lg:grid lg:grid-cols-[minmax(0,1fr)_calc(clamp(25rem,37vw,34rem)+var(--right))] lg:grid-rows-[auto_1fr] print:hidden">
        <div className="relative z-1 min-w-0">
          <RunStrip />
          <div className="left-x"><Headline /><Changes /><Todos /></div>
        </div>
        <aside className={`relative flex flex-col lg:sticky lg:top-14 lg:row-span-2 lg:h-[calc(100dvh-3.5rem-var(--covered))] lg:self-start lg:overflow-clip ${drafts.length ? "max-lg:mt-10 max-lg:border-y max-lg:border-line" : "max-lg:*:first:hidden"} ${hasAside ? "bg-paper lg:border-l lg:border-line" : ""}`}>
          <Drafts />
          {state.lastRunAt && <div className="right-x border-t border-line bg-paper py-3 max-lg:hidden"><AskBox /></div>}
          {view && <Panel view={view} hasBack={panels.length > 1} />}
        </aside>
        <div className="left-x min-w-0 pb-16"><Facts /><Materials /><AskSection /><Footer /></div>
      </main>
      <Dock />
      {(wide || !view) && <ToastBar />}
      <PrintPage draft={drafts.find(draft => draft.id === draftId && draft.sheet) ?? drafts.find(draft => draft.sheet)} />
    </AppContext>
  );
}

/** 手机上拇指够得到的地方：问助手，和这时候最该点的那个按钮。它们在页面里别的地方也都有。还没有结果时，只有正在整理才需要 */
function Dock() {
  const { state, asking, hasNews, open } = useApp();
  const next = useNextButton();
  const news = chatNews(asking, hasNews);
  if (!state.lastRunAt && !next) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 flex gap-2.5 border-t border-line bg-paper px-5 pt-2 pb-[calc(max(0.5rem,env(safe-area-inset-bottom))+var(--covered))] lg:hidden print:hidden">
      {state.lastRunAt && <Button className={`flex-1 ${news && hasNews ? "border-main text-main" : ""}`} onClick={() => open({ kind: "ask" })}>{news ?? "问助手"}</Button>}
      {next
        ? <Button look={next.look} className="flex-1" onClick={next.press}>{next.label}</Button>
        : <Button className="flex-1" onClick={() => open({ kind: "material", id: null })}>加材料</Button>}
    </div>
  );
}

function Opening({ problem, onRetry }: { problem: string | null; onRetry(): unknown }) {
  return (
    <main className="left-x pt-24">
      <h1 className="text-[1.5rem]/9 font-semibold tracking-[-0.02em] lg:text-[1.875rem]/11">林可的跟进助手</h1>
      {problem ? (
        <><p className="mt-3">{problem}</p><Button look="main" className="mt-5" onClick={onRetry}>再打开一次</Button></>
      ) : <p className="mt-3 text-soft">正在打开…</p>}
    </main>
  );
}
