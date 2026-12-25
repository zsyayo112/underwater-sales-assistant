"use client";
// 这次变了什么：有变化才出现。哪件事、原来怎么说、现在怎么说、为什么
import { useState } from "react";
import type { Change } from "@/src/shared/types";
import { useApp } from "./app-context";
import { Button, Phrases } from "./ui";

const KIND: Record<Change["kind"], string> = { 新增: "新增", 变了: "变了", 撤掉: "撤掉了", 恢复: "变回来了" };

export function Changes() {
  const { state } = useApp();
  const [seen, setSeen] = useState<string | null>(null);
  const { changes } = state;
  const runId = changes[0]?.runId;
  if (!changes.length || seen === runId) return null;
  return (
    <section id="changes" aria-labelledby="changes-title" className="mt-7 scroll-mt-32 rounded-xl bg-main-soft px-5 pt-1.5 pb-4">
      <div className="flex items-center justify-between gap-x-4">
        <h2 id="changes-title" className="text-lg font-semibold">这次变了 {changes.length} 处</h2>
        <Button look="quiet" onClick={() => setSeen(runId ?? null)}>知道了</Button>
      </div>
      <dl className="space-y-3">{changes.map(change => <Row key={change.id} change={change} />)}</dl>
    </section>
  );
}

function Row({ change: { kind, subject, before, after, why, factIds } }: { change: Change }) {
  const { state, open } = useApp();
  const fact = state.facts.find(one => factIds.includes(one.id));
  return (
    <div className="ledger">
      <dt className="text-pretty"><b>{subject}</b><span className="ml-2 text-sm text-soft lg:ml-0 lg:block">{KIND[kind]}</span></dt>
      <dd>
        <p>
          {before && <><span className="sr-only">原来：</span><span className="text-soft">{before}</span></>}
          {before && after && <span aria-hidden className="mx-2 text-soft">→</span>}
          {after && <><span className="sr-only">现在：</span><b><Phrases text={after} /></b></>}
        </p>
        <p>
          <Phrases text={why} />{" "}
          {fact && <Button look="inline" onClick={() => open({ kind: "fact", id: fact.id })}>看依据</Button>}
        </p>
      </dd>
    </div>
  );
}
