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
    <div className="space-y-7">
      <div className="rounded-xl bg-wash px-5 py-4">
        <label className="flex min-h-11 items-center gap-3 font-semibold">
          <input type="checkbox" role="switch" checked={pretendPrimaryDown} onChange={() => act(backend => backend.editSettings({ pretendPrimaryDown: !pretendPrimaryDown }))} className="relative h-6 w-11 shrink-0 appearance-none rounded-full border border-soft bg-paper transition-colors after:absolute after:top-0.5 after:left-0.5 after:size-4.5 after:rounded-full after:bg-soft after:transition-transform checked:border-main checked:bg-main checked:after:translate-x-5 checked:after:bg-on-main" />
          假装主模型出错
        </label>
        <p>打开以后，主模型每次都当成连不上，看助手会不会自己换到备用模型。</p>
        {pretendPrimaryDown && !isWorking(run) && <Button className="mt-3" onClick={start}>现在整理一遍，看它怎么换</Button>}
      </div>
      {run ? <Log run={run} /> : <p className="text-soft">现在看到的是预先整理好的结果。点一次“重新整理”，这里会写出每一步。</p>}
    </div>
  );
}

function Log({ run }: { run: RunView }) {
  const steps = STEPS.map(({ step, doing }) => ({ step, doing, entries: run.log.filter(entry => entry.step === step) }));
  const others = run.log.filter(entry => entry.step === null);
  return (
    <div>
      <p><b>{run.state}</b>{run.startedAt && `，${formatTime(run.startedAt)} 开始`}{run.finishedAt && run.startedAt && `，用了 ${duration(toMs(run.finishedAt) - toMs(run.startedAt))}`}</p>
      {run.error && <p className="text-late">{run.error}</p>}
      <Total log={run.log} />
      <ol className="mt-4">
        {steps.map(({ step, doing, entries }, index) => (
          <li key={step} className="border-t border-line py-3">
            <h3 className="font-semibold">{index + 1}. {step}<span className="ml-2 text-sm font-normal text-soft">{doing}</span></h3>
            {entries.map((entry, at) => <Entry key={at} entry={entry} />)}
            {!entries.length && <p className="text-sm text-soft">{run.state === "完成" ? "这次用不着这一步" : "还没做到这一步"}</p>}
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
    <p className="text-sm text-soft">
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
      <p className="whitespace-pre-line">{entry.text}</p>
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-soft">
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
