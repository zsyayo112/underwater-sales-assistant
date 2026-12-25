"use client";
// 一打开先看到的：最急的是什么、什么时候到期、哪个数不能再用
import type { RunView } from "@/src/shared/types";
import { useApp } from "./app-context";
import { sentences } from "./line-break";
import { useNextButton } from "./run-strip";
import { describeDue } from "./time";
import { Button, Phrases } from "./ui";
import { deadNumbers, endSentence, groupOf, isFromElsewhere, type Reminder, remindersOf, sortTodos } from "./words";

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

/** 有过期的、快到期的、该催的，先说这些；都没有就说最近的一个期限 */
function Reminders() {
  const { state, now, open } = useApp();
  const urgent = remindersOf(state.todos, now);
  if (urgent.length) {
    return (
      <ul>
        {urgent.slice(0, 3).map(({ todo, urgency, text }) => (
          <li key={todo.id}>
            <button type="button" className={`-my-1 min-h-11 py-2 text-left font-semibold hover:underline ${TONE[urgency]}`} onClick={() => open({ kind: "todo", id: todo.id })}>
              {text}：{todo.title}
            </button>
          </li>
        ))}
      </ul>
    );
  }
  const next = sortTodos(state.todos).find(todo => todo.due && groupOf(todo) === "要做");
  if (!next?.due) return null;
  const { when, left } = describeDue(next.due, now);
  return <p className="font-semibold text-main">{when}，{left}</p>;
}

function DeadNumbers() {
  const { state, open } = useApp();
  return deadNumbers(state.facts).map(({ amount, fact }) => (
    <button key={fact.id} type="button" onClick={() => open({ kind: "fact", id: fact.id })} className="group mt-5 flex min-h-11 items-center gap-x-4 text-left">
      <s className="shrink-0 text-2xl font-semibold whitespace-nowrap text-soft decoration-late decoration-2">{amount}</s>
      <span className="text-pretty"><b className="text-late">不能再报。</b>{fact.reason && <Phrases text={endSentence(fact.reason)} />} <span className="whitespace-nowrap text-main group-hover:underline">看依据</span></span>
    </button>
  ));
}

/** 没有结果可看时的标题，跟着整理走到哪一步变 */
function titleBefore(run: RunView | null, count: number): string {
  if (!count) return "这个项目还没有材料。";
  if (run?.state === "排队") return `${count} 份材料排上队了。`;
  if (run?.state === "在跑") return `正在整理这 ${count} 份材料。`;
  return `有 ${count} 份材料，还没整理${run?.step ? "完" : "过"}。`;
}

/** 还没有结果可看：没有材料，还没点过整理，或者第一次整理还没做完 */
function NotYet() {
  const { state, start, open } = useApp();
  // 排上队以后，"停下""接着整理"都在最上面那一条里，手机上在最下面
  const begun = useNextButton() !== null;
  const count = state.materials.filter(material => !material.removed && !isFromElsewhere(state, material)).length;
  const text = !count ? "把拜访的录音转写、微信、便签贴进来，或者传 Word、表格、图片。助手会列出要做的事，写好要发的消息。"
    : begun ? "整理好以后，要做的事和写好的消息会出现在这里。"
    : "点“开始整理”，助手会读完这些材料，列出要做的事，写好要发的消息。";
  return (
    <div className="pt-10 lg:pt-16">
      <h1 className="text-[1.625rem]/10 font-semibold lg:text-[2.125rem]/13"><Phrases text={titleBefore(state.run, count)} /></h1>
      <p className="mt-3 max-w-xl">{text}</p>
      {!count && <Button look="main" className="mt-6" onClick={() => open({ kind: "material", id: null })}>加材料</Button>}
      {count > 0 && !begun && <Button look="main" className="mt-6" onClick={start}>开始整理</Button>}
    </div>
  );
}
