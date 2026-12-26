"use client";
// 问助手：随时能问，回答带出处
import { useEffect, useRef, useState } from "react";
import type { ChatTurn } from "@/src/shared/types";
import { useApp } from "./app-context";
import { AskBox } from "./ask-box";
import { progressText, questionIdeas } from "./ask-words";
import { useChatScroll } from "./chat-scroll";
import { Suggest } from "./suggest";
import { Button, Struck, SUMMARY } from "./ui";
import { deadNumbers, sourceTitle } from "./words";

export function Ask() {
  const { state, asking, offline, ask, markSeen } = useApp();
  const { chat } = state;
  const isWaiting = asking?.state === "在答";
  const { box, onScroll, remember, isBelow, showLast } = useChatScroll(state.projectId, `${chat.at(-1)?.id} ${asking?.state}`, isWaiting ? asking.id : null);
  useEffect(markSeen, [markSeen]);
  const asked = new Set(chat.map(turn => turn.text));
  const ideas = asking ? [] : questionIdeas(state.facts, state.todos).filter(idea => !asked.has(idea)).slice(0, chat.length ? 2 : 3);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* 读屏软件不跟着念这一块，不然问题会念两遍；要念的在 Spoken 里 */}
        <div ref={box} onScroll={onScroll} role="log" aria-live="off" aria-label="聊过的" tabIndex={0} className="right-x flex min-h-0 flex-1 flex-col overflow-y-auto pb-4 -outline-offset-2">
          {/* 话少时靠着最下面。手机上键盘弹出来，浏览器会把输入框推到键盘上方，挨着它的才看得见 */}
          <div className="mt-auto shrink-0">
            {chat.map(turn => (turn.role === "林可" ? <Question key={turn.id} text={turn.text} /> : <Reply key={turn.id} turn={turn} onLeave={remember} />))}
            {asking && <Question text={asking.question} />}
            {isWaiting && <p className="mt-1 flex items-start gap-2 text-sm text-soft"><span aria-hidden className="mt-[calc((1lh-0.375rem)/2)] inline-block size-1.5 shrink-0 animate-pulse rounded-full bg-main" />{progressText(asking, offline)}</p>}
            {asking?.state === "没答成" && (
              <>
                <p className="mt-1 text-sm font-medium text-late">{asking.error}</p>
                {asking.canRetry && <Button className="mt-2" onClick={() => void ask(asking.question)}>再问一次</Button>}
              </>
            )}
            {ideas.length > 0 && (
              <ul className={chat.length ? "mt-4 border-t border-line pt-2" : ""}>
                {ideas.map(idea => <li key={idea}><Button look="quiet" className="text-left whitespace-normal" onClick={() => void ask(idea)}>{idea}</Button></li>)}
              </ul>
            )}
          </div>
        </div>
        {isBelow && <div className="absolute inset-x-0 bottom-3 flex justify-center"><Button className="shadow-menu" onClick={showLast}>看回答</Button></div>}
      </div>
      <Spoken />
      <div className="right-x border-t border-line py-3"><AskBox inPanel /></div>
    </div>
  );
}

/** 只给读屏软件听：开始答了、答的是什么、没答成。打开聊天时不念以前的 */
function Spoken() {
  const { state, asking } = useApp();
  const last = state.chat.at(-1);
  const [text, setText] = useState("");
  const heard = useRef<string | undefined>(last?.id);
  useEffect(() => {
    if (asking) setText(asking.state === "在答" ? "正在答" : asking.error ?? "");
    else if (last && last.id !== heard.current) setText(last.text);
    heard.current = last?.id;
  }, [asking?.state, last?.id]);
  return <p role="status" className="sr-only">{text}</p>;
}

/** 太长的先放四行，点一下看全 */
function Question({ text }: { text: string }) {
  // 线画在这一块上面的空里。问题停在最上面时，线和空都滚出去了，字顶着头，不白占地方，也不会和标题下面那条叠成两条
  const look = "relative mt-9 mb-1.5 text-base font-semibold whitespace-pre-line text-ink before:absolute before:inset-x-0 before:-top-4 before:border-t before:border-line first:mt-2 first:before:hidden";
  const said = <span className="sr-only">你问：</span>;
  if (text.length <= 120 && text.split("\n").length <= 4) return <p data-question className={look}>{said}{text}</p>;
  return (
    <details data-question className={`group/text ${look}`}>
      <summary className={SUMMARY}><span className="line-clamp-4 group-open/text:line-clamp-none">{said}{text}</span></summary>
    </details>
  );
}

const FIRST_QUOTES = 3;

function Reply({ turn, onLeave }: { turn: ChatTurn; onLeave(): void }) {
  const { state, openNext } = useApp();
  const [all, setAll] = useState(false);
  // 答的时候还能用、后来不能用了的价，在这里也要划掉，不然她会照着旧的回答去报
  const dead = deadNumbers(state.facts).map(({ yuan }) => yuan);
  const show = (materialId: string, quote: string) => () => { onLeave(); openNext({ kind: "source", materialId, quote }); };
  return (
    <div>
      {/* 一行一行分开认数，不然上一行结尾的数会和下一行开头的粘在一起 */}
      {turn.text.split("\n").map((line, index) => <p key={index} className="min-h-[1lh] text-base leading-relaxed text-ink"><Struck text={line} only={dead} /></p>)}
      {turn.quotes.length > 0 && (
        <ul className="mt-2 space-y-1">
          {turn.quotes.slice(0, all ? undefined : FIRST_QUOTES).map(({ materialId, text }, index) => (
            <li key={index}>
              <button type="button" onClick={show(materialId, text)} className="min-h-11 w-full border-l-2 border-line py-1.5 pl-3 text-left text-sm text-ink transition-colors hover:border-main hover:bg-surface/60">
                「{text}」<span className="mt-0.5 block text-sm text-soft lg:text-xs">{sourceTitle(state, materialId)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!all && turn.quotes.length > FIRST_QUOTES && <Button look="quiet" onClick={() => setAll(true)}>再看 {turn.quotes.length - FIRST_QUOTES} 条</Button>}
      {turn.suggestMaterial && <Suggest turn={turn} text={turn.suggestMaterial} />}
    </div>
  );
}
