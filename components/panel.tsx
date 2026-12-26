"use client";
// 滑出来的那一块：电脑上从右边盖住消息那一栏，左边照样能点；手机上从下面升起
import { useEffect, useLayoutEffect, useRef } from "react";
import type { PageState } from "@/src/shared/api";
import { type PanelView, useApp } from "./app-context";
import { Ask } from "./ask";
import { DraftMenu, DraftView } from "./drafts";
import { FactEvidence, SourceEvidence, TodoEvidence } from "./evidence";
import { MaterialForm } from "./material-form";
import { Memory, PersonEvidence } from "./memory";
import { Process } from "./process";
import { ToastBar } from "./toast";
import { Button, Phrases, useWide } from "./ui";
import { sourceTitle } from "./words";

export function Panel({ view, hasBack }: { view: PanelView; hasBack: boolean }) {
  const { state, close, back } = useApp();
  const wide = useWide();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLDivElement>(null);
  const draft = useDraft();

  // 用 useLayoutEffect：关上时元素还在页面里，焦点才能回到原来点的那个按钮
  useLayoutEffect(() => {
    const box = dialog.current!;
    if (wide) box.show();
    else box.showModal();
    return () => box.close();
  }, [wide]);

  // 要打字的，光标直接放进框里；别的放在标题上，读屏软件从标题念起
  useEffect(() => {
    const target = dialog.current!.querySelector<HTMLElement>("[data-focus]") ?? heading.current;
    target?.focus({ preventScroll: true });
  }, [view, wide]);

  // 电脑上不是独占的弹窗，浏览器不管 Esc，要自己接
  useEffect(() => {
    if (!wide) return;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) close(); };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [wide, close]);

  return (
    <dialog
      ref={dialog} aria-labelledby="panel-title"
      onCancel={event => { event.preventDefault(); close(); }}
      // 要点在面板上面变暗的地方才关。面板最下面留给 iPhone 横条的那一截，点到的也是它自己
      onClick={({ target, currentTarget, clientY }) => { if (!wide && target === currentTarget && clientY < currentTarget.getBoundingClientRect().top) close(); }}
      className="z-10 max-h-none max-w-none flex-col bg-paper text-ink open:flex backdrop:bg-black/50 max-lg:fixed max-lg:inset-x-0 max-lg:top-auto max-lg:bottom-0 max-lg:h-[88dvh] max-lg:w-full max-lg:pb-[max(var(--covered),env(safe-area-inset-bottom))] max-lg:rounded-t-xl max-lg:border-t max-lg:border-line-strong max-lg:shadow-menu max-lg:animate-from-below lg:absolute lg:inset-0 lg:size-full lg:animate-from-right lg:shadow-sheet print:hidden"
    >
      <header className="flex items-start justify-between gap-x-4 border-b border-line right-x pt-3 pb-2.5 lg:pt-4 lg:pb-3">
        <div id="panel-title" ref={heading} tabIndex={-1} className="min-w-0 flex-1 outline-none">
          {view.kind === "draft" && draft ? <DraftMenu draft={draft} /> : <h2 className="py-2.25 text-lg font-semibold tracking-[-0.01em] text-ink text-balance lg:py-1.25"><Phrases text={titleOf(view, state)} fit={13} /></h2>}
        </div>
        <div className="flex items-center gap-x-4">
          {hasBack && <Button look="quiet" onClick={back}>返回</Button>}
          <Button look="quiet" onClick={close}>关上</Button>
        </div>
      </header>
      <Content view={view} />
      {/* 手机上面板是独占的，放在它外面的提示条看得见、点不动，所以要放进来 */}
      {!wide && <ToastBar high={view.kind === "ask"} />}
    </dialog>
  );
}

/** 现在看的是哪一份消息 */
function useDraft() {
  const { state, draftId } = useApp();
  return state.drafts.find(one => one.id === draftId);
}

function titleOf(view: PanelView, state: PageState): string {
  switch (view.kind) {
    case "fact": return state.facts.find(fact => fact.id === view.id)?.subject ?? "依据";
    case "todo": return state.todos.find(todo => todo.id === view.id)?.title ?? "依据";
    case "source": return sourceTitle(state, view.materialId);
    case "material": return view.id ? "改材料" : "加材料";
    case "person": return state.people.find(person => person.id === view.id)?.name ?? "依据";
    case "draft": return "写好的内容";
    case "ask": return "问助手";
    case "memory": return "记忆";
    case "process": return "运行过程";
  }
}

function Content({ view }: { view: PanelView }) {
  const { state } = useApp();
  const draft = useDraft();
  const scroll = "right-x min-h-0 flex-1 overflow-y-auto pt-4 pb-8";
  switch (view.kind) {
    case "fact": return <FactEvidence key={view.id} id={view.id} />;
    case "todo": return <TodoEvidence key={view.id} id={view.id} />;
    case "source": return <SourceEvidence key={view.materialId} materialId={view.materialId} quote={view.quote} />;
    case "person": return <PersonEvidence key={view.id} id={view.id} />;
    case "ask": return <Ask />;
    case "material": return <div className={scroll}><MaterialForm key={view.id} material={state.materials.find(one => one.id === view.id) ?? null} /></div>;
    case "memory": return <div className={scroll}><Memory /></div>;
    case "process": return <div className={scroll}><Process /></div>;
    case "draft": return draft && <div className={scroll}><DraftView key={draft.id} draft={draft} /></div>;
  }
}
