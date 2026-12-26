"use client";
// 页面最上面那一条：示例结果、有改动、整理到哪了、停在哪、没整理成。结果已经是最新的，就没有这一条
import { type ReactNode, useEffect, useRef } from "react";
import type { RunView } from "@/src/shared/types";
import { useApp } from "./app-context";
import { Button, jumpTo, Phrases, useWide } from "./ui";
import { failedAlone, isWorking, sourceTitle, startLabel, STEPS } from "./words";

const LOOK = {
  main: "border-b border-main-line bg-main-soft text-ink",
  soon: "border-b border-soon-line bg-soon-soft text-ink",
  late: "border-b border-late-line bg-late-soft text-ink",
};

interface StripProps {
  look: keyof typeof LOOK;
  text: ReactNode;
  /** 进度条。电脑上在文字和按钮中间，手机上占下面一行 */
  bar?: ReactNode;
  /** 除了"这时候最该点的"，还有哪些按钮 */
  buttons?: ReactNode;
  /** 话长、按钮又多，手机上按钮放到下一行 */
  long?: boolean;
}

function Strip({ look, text, bar, buttons, long = false }: StripProps) {
  const next = useNextButton();
  const wide = useWide();
  return (
    <div role="status" className={`left-x flex flex-wrap items-center gap-x-4 lg:min-h-12 lg:gap-x-5 ${LOOK[look]}`}>
      {/* 至少留四个字宽：字放大以后放不下，就让按钮换行，不把话挤成一个字一行 */}
      <p className={`min-w-[4em] text-sm font-medium tabular-nums ${bar ? "max-lg:flex-1 lg:min-w-40" : "flex-1"} ${long ? "pt-2.5 max-lg:basis-full lg:pb-2.5" : "py-2.5"}`}>{text}</p>
      {bar}
      {buttons}
      {/* 手机上最下面也有这个按钮，但可能被浏览器的工具栏盖住，所以这里也放一个不抢眼的 */}
      {next && <Button look={wide ? next.look : "quiet"} onClick={next.press}>{next.label}</Button>}
    </div>
  );
}

/** 这时候最该点的那一个。电脑上在最上面那一条里，手机上还放在最下面，拇指够得到；没有就是 null */
export function useNextButton(): { label: string; look: "main" | "plain"; press(): unknown } | null {
  const { state, runProblem, start, actOnRun } = useApp();
  const { run, isStale, lastRunAt } = state;
  if (run && isWorking(run)) return { label: run.state === "排队" ? "取消" : "停下", look: "plain", press: () => actOnRun("stop") };
  // 再点还是一样的，就不放按钮让她白点
  if (runProblem) return runProblem.canRetry ? { label: "再试一次", look: "main", press: start } : null;
  // 停下的、没做成的，都从断开的地方接着做，做完的不重来
  if (run?.state === "停了" || run?.state === "出错") return { label: startLabel(state), look: "main", press: () => actOnRun("resume") };
  return isStale && lastRunAt ? { label: startLabel(state), look: "main", press: start } : null;
}

/** 在页面下面点了"重新整理"，这一条已经滚出去了，就带她回到最上面看进度 */
export function RunStrip() {
  const { state, runProblem } = useApp();
  const box = useRef<HTMLDivElement>(null);
  const isNews = isWorking(state.run) || runProblem !== null;
  useEffect(() => {
    // 60 是顶栏的高度，被它挡住也算看不见
    if (isNews && box.current!.getBoundingClientRect().bottom < 60) window.scrollTo({ top: 0 });
  }, [isNews]);
  return <div ref={box} className="lg:sticky lg:top-14 lg:z-20"><Now /></div>;
}

function Now() {
  const { state, runProblem, start } = useApp();
  const { run, lastRunAt, isStale, isSample } = state;
  if (run?.state === "排队") return <Strip look="main" text={run.ahead > 0 ? `排队，前面 ${run.ahead} 个` : "排队，马上轮到"} />;
  if (run?.state === "在跑") return <Working run={run} />;
  if (runProblem) return <Strip look="soon" text={<Phrases text={runProblem.text} />} />;
  if (run?.state === "停了") return <Strip look="main" text={run.done < run.total ? `停在 ${run.done} / ${run.total}` : "停下了"} />;
  if (run?.state === "出错") return <Strip look="late" text={<Phrases text={`没整理成：${run.error ?? "原因不清楚"}`} />} />;
  if (!lastRunAt) return null;
  if (isStale) return <Strip look="main" text="有改动" />;
  if (run?.failed.length) return <Failed run={run} />;
  if (!isSample) return null;
  return <Strip look="main" text="示例结果" buttons={<><Button look="quiet" onClick={() => jumpTo("materials")}>改材料</Button><Button look="quiet" onClick={start}>重新整理</Button></>} />;
}

/** 六步连成一条，一步占六分之一 */
function Working({ run }: { run: RunView }) {
  const at = Math.max(0, STEPS.findIndex(({ step }) => step === run.step));
  const part = run.total ? run.done / run.total : 0;
  const bar = (
    <span aria-hidden className="h-1 overflow-hidden rounded-xs bg-line max-lg:order-last max-lg:mb-3 max-lg:basis-full lg:flex-1">
      <span className="block h-full rounded-xs bg-main transition-[width] duration-200" style={{ width: `${Math.max(3, ((at + part) / STEPS.length) * 100)}%` }} />
    </span>
  );
  // 数字每秒在变，读屏软件不用每次都念
  const count = run.total > 1 && <span aria-live="off" className="ml-2 text-sm whitespace-nowrap text-soft tabular-nums">{run.done} / {run.total}</span>;
  return <Strip look="main" text={<>{STEPS[at]!.name}{count}</>} bar={bar} />;
}

/** 只有一份时，写明原因和怎么办；有好几份，原因写在材料那一栏的每一行 */
function Failed({ run }: { run: RunView }) {
  const { state, start, open } = useApp();
  const alone = failedAlone(state);
  const text = alone ? `“${sourceTitle(state, alone.materialId)}”没读成：${alone.reason}` : `${run.failed.length} 份材料没读成`;
  // 照片认不出字，才需要她来填；本来就有文字的，再读一次就行
  const noText = state.materials.some(material => material.id === alone?.materialId && !material.text.trim());
  return (
    <Strip
      look="soon" text={<Phrases text={text} />} long
      buttons={(
        <>
          {!alone && <Button look="quiet" onClick={() => jumpTo("materials")}>去看</Button>}
          {noText && <Button look="quiet" onClick={() => open({ kind: "material", id: alone!.materialId })}>自己填</Button>}
          <Button look="quiet" onClick={start}>再读一次</Button>
        </>
      )}
    />
  );
}
