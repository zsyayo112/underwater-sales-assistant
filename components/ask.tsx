"use client";
// 问助手：随时能问，回答带出处。助手提议记成新材料时，点了才存
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { ChatTurn } from "@/src/shared/types";
import { type PanelView, useApp } from "./app-context";
import { toIso } from "./time";
import { Button, Section, useWide } from "./ui";
import { questionIdeas, sourceTitle, startLabel } from "./words";

export function Ask() {
  const { state, asking, ask } = useApp();
  const box = useRef<HTMLDivElement>(null);
  const count = state.chat.length;
  // 有了新的一句，就滚到最下面
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [count, asking]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={box} className="right-x min-h-0 flex-1 overflow-y-auto pb-4" aria-live="polite">
        {!count && !asking && <Ideas onPick={ask} />}
        {state.chat.map(turn => (turn.role === "林可" ? <Question key={turn.id} text={turn.text} /> : <Reply key={turn.id} turn={turn} />))}
        {asking && <><Question text={asking} /><p className="text-soft">正在材料里找…</p></>}
      </div>
      <div className="right-x border-t border-line py-3"><AskBox inPanel /></div>
    </div>
  );
}

function Ideas({ onPick }: { onPick(question: string): unknown }) {
  const { state } = useApp();
  return (
    <div className="pt-1">
      <p className="text-soft">只按材料回答，每句都带出处。可以这样问：</p>
      <ul className="mt-1">
        {questionIdeas(state.facts, state.todos).map(idea => <li key={idea}><Button look="quiet" className="text-left whitespace-normal" onClick={() => onPick(idea)}>{idea}</Button></li>)}
      </ul>
    </div>
  );
}

const Question = ({ text }: { text: string }) => <p className="mt-6 mb-1 font-semibold first:mt-1"><span className="sr-only">你问：</span>{text}</p>;

function Reply({ turn }: { turn: ChatTurn }) {
  const { state, openNext } = useApp();
  const source = (view: PanelView) => () => openNext(view);
  return (
    <div>
      <p className="whitespace-pre-line">{turn.text}</p>
      {turn.quotes.length > 0 && (
        <ul className="mt-1">
          {turn.quotes.map(({ materialId, text }, index) => (
            <li key={index}>
              <button type="button" onClick={source({ kind: "source", materialId, quote: text })} className="min-h-11 w-full border-l-2 border-line py-1 pl-3 text-left hover:border-main">
                「{text}」<span className="block text-sm text-soft">{sourceTitle(state, materialId)}，<span className="text-main">看原文</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {turn.suggestMaterial && <Suggest text={turn.suggestMaterial} />}
    </div>
  );
}

function Suggest({ text }: { text: string }) {
  const { state, act, setToast } = useApp();
  // 刷新以后也认得出来：同样的话已经在材料里，就不再问一遍
  const kept = state.materials.some(material => material.origin === "user" && material.text === text);
  const [skipped, setSkipped] = useState(false);
  if (skipped) return null;
  if (kept) return <p className="mt-2 text-sm text-soft">已经记成材料。点“{startLabel(state)}”，要做的事会跟着变。</p>;
  async function keep() {
    const input = { projectId: state.projectId, kind: "note" as const, title: "聊天里说的新情况", time: toIso(Date.parse(state.now)), by: "林可", text };
    if (await act(backend => backend.addMaterial(input))) setToast({ text: `记成材料了。点“${startLabel(state)}”，看哪些会变。` });
  }
  return (
    <div className="mt-2 rounded-xl bg-main-soft px-4 py-3">
      <p>要把“{text}”记成新材料吗？</p>
      <div className="mt-2 flex gap-3"><Button look="main" onClick={keep}>记成新材料</Button><Button onClick={() => setSkipped(true)}>不用记</Button></div>
    </div>
  );
}

/** 手机上排在材料后面。最下面那条按钮万一被浏览器的工具栏盖住，从这里也能问 */
export function AskSection() {
  const { state } = useApp();
  if (useWide() || !state.materials.length) return null;
  return <Section id="ask" title="问助手"><AskBox titled /></Section>;
}

/** 电脑上一直在右下角，随时能问；问了以后打开面板，面板里也用它。titled 表示上面已经写着"问助手"，框里不用再写一遍 */
export function AskBox({ inPanel = false, titled = inPanel }: { inPanel?: boolean; titled?: boolean }) {
  const { state, question, setQuestion, asking, ask, open } = useApp();
  // 手机上不自动放光标：键盘弹出来会挡住那几个能直接点的问题
  const wide = useWide();
  const example = `例如：${questionIdeas(state.facts, state.todos)[0]}`;
  function send() {
    const text = question.trim();
    if (!text || asking) return;
    setQuestion("");
    if (!inPanel) open({ kind: "ask" });
    void ask(text);
  }
  function onKeyDown(event: KeyboardEvent) {
    // 中文输入法选字时也会按回车，这时候不能发出去
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  }
  return (
    <form className="flex items-end gap-2" onSubmit={event => { event.preventDefault(); send(); }}>
      <textarea
        rows={1} value={question} onChange={event => setQuestion(event.target.value)} onKeyDown={onKeyDown} maxLength={1000}
        data-focus={(inPanel && wide) || undefined} aria-label="问助手" placeholder={titled ? example : `问助手，${example}`}
        className="field-sizing-content max-h-32 min-h-11 min-w-0 flex-1 resize-none rounded-lg border border-line bg-paper px-3 py-2"
      />
      <Button type="submit" className="lg:min-h-11">问</Button>
    </form>
  );
}
