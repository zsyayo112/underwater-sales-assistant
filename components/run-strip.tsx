"use client";
// 页面最上面那一条：现在看到的结果是哪来的，要不要重新整理，整理到哪了
import { type ReactNode, useEffect, useRef } from "react";
import type { RunView } from "@/src/shared/types";
import { useApp } from "./app-context";
import { formatTime, toMs } from "./time";
import { Button, jumpTo, Phrases, useWide } from "./ui";
import { endSentence, isWorking, sourceTitle, startLabel, STEPS } from "./words";

const LOOK = {
  calm: "text-soft",
  main: "bg-main-soft",
  soon: "bg-soon-soft",
  late: "bg-late-soft",
};

interface StripProps {
  look: keyof typeof LOOK;
  /** 先说的那句，字粗一点 */
  lead: string;
  more?: string;
  /** 接在话后面的 */
  children?: ReactNode;
  /** 放在话下面的，例如进度条 */
  below?: ReactNode;
  /** 除了"这时候最该点的"，还有哪些按钮 */
  buttons?: ReactNode;
  /** 话很短，手机上和按钮放一行 */
  short?: boolean;
}

function Strip({ look, lead, more, children, below, buttons, short = false }: StripProps) {
  const next = useNextButton();
  const wide = useWide();
  return (
    <div role="status" data-look={look} className={`flex flex-wrap items-center gap-x-6 gap-y-1 left-x lg:py-2 ${short ? "py-0.5" : "py-2"} ${LOOK[look]}`}>
      <div className={`min-w-0 flex-1 ${short ? "" : "basis-72"}`}>
        <b className={look === "calm" ? "font-normal" : ""}><Phrases text={lead} /></b>
        {more && <Phrases text={more} />}
        {children}
        {/* 手机上最下面已经有这个按钮，但可能被浏览器的工具栏盖住，这里再放一个不抢眼的 */}
        {next && !wide && <>{" "}<Button look="inline" onClick={next.press}>{next.label}</Button></>}
        {below}
      </div>
      {next && wide && <Button look={next.look} onClick={next.press}>{next.label}</Button>}
      {buttons && <div className="flex gap-x-4">{buttons}</div>}
    </div>
  );
}

/** 这时候最该点的那一个。电脑上跟在说明后面，手机上放在最下面，拇指够得到；没有就是 null */
export function useNextButton(): { label: string; look: "main" | "plain"; press(): unknown } | null {
  const { state, runProblem, start, actOnRun } = useApp();
  const { run, isStale, lastRunAt } = state;
  if (run && isWorking(run)) return { label: run.state === "排队" ? "不排了" : "停下", look: "plain", press: () => actOnRun("stop") };
  if (runProblem) return { label: "再试一次", look: "main", press: start };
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
  // 电脑上往下滚时这一条留在上面。只是"几点整理好的"就不用留，跟着滚走
  return <div ref={box} className="lg:sticky lg:top-14 lg:z-20 lg:has-data-[look=calm]:static"><Now /></div>;
}

function Now() {
  const { state, now, runProblem, start } = useApp();
  const { run, lastRunAt, isStale, isSample } = state;
  // 把"现在"拨到过去以后，整理的时间会比"现在"还晚，写出来反而糊涂，就不写
  const when = lastRunAt && toMs(lastRunAt) <= now ? formatTime(lastRunAt) : null;
  const kept = lastRunAt ? `下面还是${when ? ` ${when} ` : "上次"}的结果，照常能看。` : "";

  if (run?.state === "排队") {
    const lead = `正在排队，${run.ahead > 0 ? `前面还有 ${run.ahead} 个` : "马上轮到"}。`;
    return <Strip look="main" lead={lead} more="排到了会自己开始，不用守着。" />;
  }
  if (run?.state === "在跑") return <Working run={run} />;
  if (runProblem) return <Strip look="soon" lead="没排上。" more={runProblem} />;
  if (run?.state === "停了") {
    if (!run.step) return <Strip look="main" lead="停下了，还没开始整理。" more={kept} />;
    const lead = `停在“${stepOf(run).name}”${run.total > 1 ? `，做了 ${run.done} / ${run.total}` : ""}。`;
    return <Strip look="main" lead={lead} more={`做完的都存着，接着整理只做剩下的。${kept}`} />;
  }
  if (run?.state === "出错") return <Strip look="late" lead="这次没整理成。" more={`${endSentence(run.error ?? "原因不清楚")}${kept}`} />;
  if (!lastRunAt) return null;
  if (isStale) return <Strip look="main" lead="材料或结论改过，还没重新整理。" more={kept} />;
  if (run?.failed.length) return <Failed run={run} />;
  if (isSample) {
    return (
      <Strip short look="main" lead="这是示例结果。" buttons={<><Button look="quiet" onClick={() => jumpTo("materials")}>去改材料</Button><Button look="quiet" className="max-lg:hidden" onClick={start}>重新整理</Button></>}>
        <span className="max-sm:hidden">改一份材料，再重新整理，看哪些会跟着变。</span>
      </Strip>
    );
  }
  return <Strip short look="calm" lead={when ? `${when} 整理好的` : "这是最新整理的结果"} buttons={<Button look="quiet" onClick={start}>重新整理</Button>} />;
}

const stepOf = (run: RunView) => STEPS.find(({ step }) => step === run.step) ?? STEPS[0]!;

function Working({ run }: { run: RunView }) {
  const at = STEPS.indexOf(stepOf(run));
  const bars = (
    <span aria-hidden className="mt-1.5 mb-1 flex gap-1">
      {STEPS.map(({ step }, index) => (
        <span key={step} className="h-1.5 flex-1 overflow-hidden rounded-full bg-paper">
          <span className="block h-full rounded-full bg-main transition-[width]" style={{ width: `${filled(run, index, at)}%` }} />
        </span>
      ))}
    </span>
  );
  return (
    <Strip look="main" lead={`第 ${at + 1} 步，共 ${STEPS.length} 步：`} more={stepOf(run).doing} below={bars}>
      {/* 数字每秒在变，读屏软件不用每次都念 */}
      {run.total > 1 && <>，<span aria-live="off" className="whitespace-nowrap">{run.done} / {run.total}</span></>}
    </Strip>
  );
}

function filled(run: RunView, index: number, at: number): number {
  if (index !== at) return index < at ? 100 : 0;
  return run.total ? Math.max(8, (run.done / run.total) * 100) : 8;
}

function Failed({ run }: { run: RunView }) {
  const { state, start, open } = useApp();
  const first = run.failed[0]!;
  const more = run.failed.length > 1 ? `等 ${run.failed.length} 份` : "";
  // 照片认不出字，才需要她来填；本来就有文字的，再读一次就行
  const noText = state.materials.some(material => material.id === first.materialId && !material.text.trim());
  return (
    <Strip
      look="soon" lead={`有材料没读成：${sourceTitle(state, first.materialId)}${more}。`} more={`${endSentence(first.reason)}其他的都整理好了。`}
      buttons={<>{noText && <Button look="quiet" onClick={() => open({ kind: "material", id: first.materialId })}>自己填文字</Button>}<Button look="quiet" onClick={start}>再读一次</Button></>}
    />
  );
}
