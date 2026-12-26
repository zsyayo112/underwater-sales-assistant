"use client";
// 运行过程：给懂技术的人看。每一步做了什么、用了哪个模型、有没有重试和换备用
import type { RunLog, RunView } from "@/src/shared/types";
import { useApp } from "./app-context";
import { formatTime, toMs } from "./time";
import { Button, Tag } from "./ui";
import { isWorking, STEPS } from "./words";

export function Process() {
  const { state, act, start } = useApp();
  const { run, pretendPrimaryDown } = state;
  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-line bg-surface px-4 py-3">
        <label className="flex min-h-11 items-center gap-3 text-sm font-medium text-ink">
          <input type="checkbox" role="switch" checked={pretendPrimaryDown} onChange={() => act(backend => backend.editSettings({ pretendPrimaryDown: !pretendPrimaryDown }))} className="relative h-5 w-9 shrink-0 appearance-none rounded-full border border-muted bg-paper transition-colors after:absolute after:top-0.5 after:left-0.5 after:size-3.5 after:rounded-full after:bg-soft after:transition-transform checked:border-main checked:bg-main checked:after:translate-x-4 checked:after:bg-on-main" />
          假装主模型出错
        </label>
        {pretendPrimaryDown && !isWorking(run) && <Button className="mt-2" onClick={start}>重新整理</Button>}
      </div>
      {run ? <Log run={run} /> : <p className="text-sm text-soft">还没有记录</p>}
    </div>
  );
}

function Log({ run }: { run: RunView }) {
  const steps = STEPS.map(({ step }) => ({ step, entries: run.log.filter(entry => entry.step === step) }));
  const others = run.log.filter(entry => entry.step === null);
  return (
    <div>
      <p className="text-sm tabular-nums text-ink"><b>{run.state}</b>{run.startedAt && `，${formatTime(run.startedAt)} 开始`}{run.finishedAt && run.startedAt && `，用了 ${duration(toMs(run.finishedAt) - toMs(run.startedAt))}`}</p>
      {run.error && <p className="mt-1 text-sm text-late">{run.error}</p>}
      <Total log={run.log} />
      <ol className="mt-4">
        {steps.map(({ step, entries }, index) => (
          <li key={step} className="border-t border-line py-3">
            <h3 className="text-sm font-semibold tabular-nums text-ink">{index + 1}. {step}</h3>
            {entries.map((entry, at) => <Entry key={at} entry={entry} />)}
            {!entries.length && <p className="text-sm text-soft">{run.state === "完成" ? "没用到" : "还没做到"}</p>}
          </li>
        ))}
      </ol>
      {others.map((entry, at) => <Entry key={at} entry={entry} />)}
    </div>
  );
}

function Total({ log }: { log: RunLog[] }) {
  const sum = (pick: (entry: RunLog) => number | undefined) => log.reduce((total, entry) => total + (pick(entry) ?? 0), 0);
  const asked = log.filter(entry => entry.model).length;
  const switched = log.filter(entry => entry.usedFallback).length;
  return (
    <p className="mt-1 font-mono text-sm leading-relaxed tabular-nums text-soft lg:text-xs">
      请求模型 {asked} 次，换备用 {switched} 次。输入 {number(sum(entry => entry.tokens?.input))} token（其中缓存 {number(sum(entry => entry.tokens?.cached))}），输出 {number(sum(entry => entry.tokens?.output))}。
    </p>
  );
}

function Entry({ entry }: { entry: RunLog }) {
  const facts = [
    entry.model,
    entry.ms !== null && seconds(entry.ms),
    entry.tokens && `输入 ${number(entry.tokens.input)}，输出 ${number(entry.tokens.output)}`,
  ].filter(Boolean).join(" · ");
  return (
    <div className="mt-2">
      <p className="text-sm leading-relaxed whitespace-pre-line text-ink">{entry.text}</p>
      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-sm tabular-nums text-soft *:font-sans lg:text-xs">
        {facts}
        {entry.tries > 1 && <Tag tone="soft">试了 {entry.tries} 次</Tag>}
        {entry.usedFallback && <Tag tone="soon">换了备用模型</Tag>}
      </p>
    </div>
  );
}

const seconds = (ms: number) => (ms < 1000 ? `${Math.round(ms)} 毫秒` : `${(ms / 1000).toFixed(1)} 秒`);
const duration = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} 秒` : `${Math.floor(ms / 60_000)} 分 ${Math.round((ms % 60_000) / 1000)} 秒`);
const number = (value: number) => value.toLocaleString("en-US");
