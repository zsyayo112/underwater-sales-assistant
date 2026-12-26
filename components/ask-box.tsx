"use client";
// 问助手的输入框。电脑上一直在右下角，手机上在材料后面；打开聊天以后，聊天最下面也是它
import { type KeyboardEvent, useEffect, useRef } from "react";
import { useApp } from "./app-context";
import { chatNews, MOST_WORDS, questionIdeas } from "./ask-words";
import { Button, Section, useWide } from "./ui";

/** 手机上排在材料后面。最下面那条按钮万一被浏览器的工具栏盖住，从这里也能问 */
export function AskSection() {
  const { state } = useApp();
  if (useWide() || !state.lastRunAt) return null;
  return <Section id="ask" title="问助手"><AskBox /></Section>;
}

export function AskBox({ inPanel = false }: { inPanel?: boolean }) {
  const { state, question, setQuestion, asking, hasNews, ask, stop, open } = useApp();
  const wide = useWide();
  const field = useRef<HTMLTextAreaElement>(null);
  const text = question.trim();
  const isTooLong = text.length > MOST_WORDS;
  const isWaiting = asking?.state === "在答";
  const news = inPanel ? null : chatNews(asking, hasNews);
  const openChat = () => { if (!inPanel) open({ kind: "ask" }); };

  // 在外面的框里写了一半再打开聊天，光标接在后面
  useEffect(() => { if (inPanel && wide) field.current!.setSelectionRange(field.current!.value.length, field.current!.value.length); }, [inPanel, wide]);

  // 问出去、停下、答完时，刚才点的那个按钮就没了，光标要有地方去。手机上不放进框里，免得弹出键盘
  useEffect(() => {
    if (!inPanel || document.activeElement !== document.body) return;
    const target = wide ? field.current : field.current!.closest("dialog")?.querySelector<HTMLElement>("#panel-title");
    target?.focus({ preventScroll: true });
  }, [isWaiting, inPanel, wide]);

  /** 空着点"问"也会打开聊天：里面有以前聊过的，和能直接点的问题 */
  function send() {
    openChat();
    if (text && !isTooLong && !isWaiting) void ask(text);
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.shiftKey) return;
    // 中文输入法选字时也会按回车，这时候不能发出去。Safari 先结束选字再报回车，只有 229 这个数看得出来
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    event.preventDefault();
    send();
  }
  return (
    <form onSubmit={event => { event.preventDefault(); send(); }}>
      {news && <Button look="quiet" onClick={openChat}>{news}</Button>}
      {isTooLong && <p role="status" className="pb-2 text-sm font-medium tabular-nums text-soon">太长了，最多 {MOST_WORDS} 字，现在 {text.length} 字</p>}
      <div className="flex items-end gap-2">
        <textarea
          ref={field} rows={1} value={question} onChange={event => setQuestion(event.target.value)} onKeyDown={onKeyDown} enterKeyHint="send"
          // 电脑上点一下就打开聊天。手机上不这样：键盘和面板一起弹出来会乱
          onClick={wide ? openChat : undefined}
          // 手机上不自动放光标：键盘弹出来会挡住那几个能直接点的问题
          data-focus={(inPanel && wide) || undefined} aria-label="问助手" placeholder={inPanel ? undefined : questionIdeas(state.facts, state.todos)[0]}
          className="field-sizing-content max-h-32 min-h-11 min-w-0 flex-1 resize-none rounded-md border border-line bg-paper px-3 py-2 text-base text-ink shadow-control transition-colors hover:border-line-strong focus:border-main lg:py-2.5 lg:text-sm"
        />
        {/* 等的时候还能接着写，写好的留在框里，答完再发 */}
        {inPanel && isWaiting
          ? <Button key="stop" className="select-none lg:min-h-11" onClick={stop}>停下</Button>
          : <Button key="ask" type="submit" className="select-none lg:min-h-11">问</Button>}
      </div>
    </form>
  );
}
