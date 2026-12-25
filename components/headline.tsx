"use client";
// 一打开先看到的：最急的是什么、哪个数不能再用。快到期、过期、该催的，写在最上面
import { useApp } from "./app-context";
import { sentences } from "./line-break";
import { useNextButton } from "./run-strip";
import { Button, Phrases } from "./ui";
import { deadNumbers, isFromElsewhere, type Reminder, remindersOf, sortTodos } from "./words";

export function Headline() {
  const { state } = useApp();
  if (!state.lastRunAt) return <NotYet />;
  const text = state.headline ?? sortTodos(state.todos)[0]?.title ?? "现在没有要做的事。";
  return (
    <div className="pt-5 lg:pt-10">
      <Reminders />
      {/* 第一句最重，后面的颜色浅一点。太长的话字小一点，免得占满一屏 */}
      <h1 className={`mt-1 font-semibold text-balance ${text.length > 45 ? "text-[1.375rem]/9 lg:text-[1.75rem]/11" : "text-[1.625rem]/10 lg:text-[2.125rem]/13"}`}>
        {sentences(text).map((sentence, index) => (
          <span key={index} className={`block ${index ? "text-soft" : ""}`}><Phrases text={sentence} fit={13} /></span>
        ))}
      </h1>
      <DeadNumbers />
    </div>
  );
}

const TONE: Record<Reminder["urgency"], string> = { 过期: "text-late", 快到期: "text-soon", 该催: "text-soon", 还早: "text-main" };

/** 都不急的时候不写，期限在每件事的左边 */
function Reminders() {
  const { state, now, open } = useApp();
  return (
    <ul>
      {remindersOf(state.todos, now).slice(0, 3).map(({ todo, urgency, text }) => (
        <li key={todo.id}>
          <button type="button" className={`-my-1 min-h-11 py-2 text-left font-semibold hover:underline ${TONE[urgency]}`} onClick={() => open({ kind: "todo", id: todo.id })}>
            {text}：{todo.title}
          </button>
        </li>
      ))}
    </ul>
  );
}

function DeadNumbers() {
  const { state, open } = useApp();
  return deadNumbers(state.facts).map(({ amount, fact }) => (
    <button key={fact.id} type="button" onClick={() => open({ kind: "fact", id: fact.id })} className="group mt-5 flex min-h-11 items-center gap-x-4 text-left">
      <s className="shrink-0 text-2xl font-semibold whitespace-nowrap text-soft decoration-late decoration-2">{amount}</s>
      <span className="text-pretty group-hover:underline group-hover:underline-offset-4"><b className="text-late">不能再报。</b>{fact.reason && <Phrases text={fact.reason} />}</span>
    </button>
  ));
}

/** 还没有结果可看：没有材料，还没点过整理，或者第一次整理还没做完 */
function NotYet() {
  const { state, start, open } = useApp();
  // 排上队以后，"停下""接着整理"都在最上面那一条里
  const begun = useNextButton() !== null;
  const count = state.materials.filter(material => !material.removed && !isFromElsewhere(state, material)).length;
  return (
    <div className="pt-10 lg:pt-16">
      <h1 className={count ? "text-[1.625rem]/10 font-semibold lg:text-[2.125rem]/13" : "sr-only"}>{count || "没有"}{count ? " 份" : ""}材料</h1>
      {!count && <Button look="main" onClick={() => open({ kind: "material", id: null })}>加材料</Button>}
      {count > 0 && !begun && <Button look="main" className="mt-6" onClick={start}>开始整理</Button>}
    </div>
  );
}
