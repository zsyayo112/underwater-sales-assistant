"use client";
// 这次变了什么：有变化才出现。哪件事、原来怎么说、现在怎么说、为什么。点一下看依据
import { useState } from "react";
import type { Change } from "@/src/shared/types";
import { useApp } from "./app-context";
import { widthOf } from "./line-break";
import { Button, Cross, Phrases } from "./ui";

const LONG = 36;
/** 先放几处，其余的点了再看，不把要做的事挤到下一屏 */
const FIRST = 3;

export function Changes() {
  const { state } = useApp();
  const [seen, setSeen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const { changes } = state;
  const runId = changes[0]?.runId;
  if (!changes.length || seen === runId) return null;
  return (
    <section id="changes" aria-labelledby="changes-title" className="mt-6 scroll-mt-32 rounded-lg border border-main-line bg-main-soft px-4 pt-1.5 pb-2.5">
      <div className="flex items-center justify-between gap-x-4">
        <h2 id="changes-title" className="text-sm font-semibold text-ink">变了 {changes.length} 处</h2>
        <Cross name="关上" className="-mr-3" onClick={() => setSeen(runId ?? null)} />
      </div>
      <ul>{changes.slice(0, all ? undefined : FIRST).map(change => <li key={change.id}><Row change={change} /></li>)}</ul>
      {!all && changes.length > FIRST && <Button look="quiet" onClick={() => setAll(true)}>再看 {changes.length - FIRST} 处</Button>}
    </section>
  );
}

function Row({ change: { kind, subject, before, after, why, factIds } }: { change: Change }) {
  const { state, open } = useApp();
  const fact = state.facts.find(one => factIds.includes(one.id));
  const Box = fact ? "button" : "div";
  return (
    <Box className="group ledger w-full py-1.5 text-left" {...(fact && { type: "button", onClick: () => open({ kind: "fact", id: fact.id }) })}>
      <b className="text-sm font-semibold text-pretty text-ink">{subject}</b>
      <span className="min-w-0">
        <span className={`block text-base lg:text-sm ${fact ? "transition-colors group-hover:text-main" : ""}`}>
          {before && (
            // 原来的说法太长就只露两行，点进去能看全
            <span className={`mr-2 text-soft ${widthOf(before) > LONG ? "line-clamp-2" : ""}`}><span className="sr-only">原来：</span>{kind === "撤掉" ? <s>{before}</s> : before}</span>
          )}
          {after && <span className="inline-block">{before && <span aria-hidden className="mr-2 text-soft">→</span>}<span className="sr-only">现在：</span><b className="font-semibold"><Phrases text={after} fit={14} /></b></span>}
        </span>
        <span className="mt-0.5 block text-sm text-soft"><Phrases text={why} /></span>
      </span>
    </Box>
  );
}
