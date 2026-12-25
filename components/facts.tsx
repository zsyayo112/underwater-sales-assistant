"use client";
// 项目情况：一件事一行，现在怎么说、原来怎么说。点一下看依据
import { useState } from "react";
import type { Fact } from "@/src/shared/types";
import { useApp } from "./app-context";
import { Button, Phrases, Section, Tag, useWide } from "./ui";
import { type FactRow, factRows, isDeadPrice } from "./words";

const SEARCH_FROM = 25;

export function Facts() {
  const { state } = useApp();
  const [word, setWord] = useState("");
  if (!state.facts.length) return null;
  const all = factRows(state.facts);
  const rows = all.filter(row => matches(row, word.trim()));
  // 变过的、没定的最容易说错，放前面
  const changed = rows.filter(({ now, before }) => !now.rule && before.length > 0);
  const open = rows.filter(({ now, before }) => !now.rule && !before.length && now.status === "待确认");
  const settled = rows.filter(({ now, before }) => !now.rule && !before.length && now.status !== "待确认");
  const rules = rows.filter(({ now }) => now.rule);
  return (
    <Section id="facts" title="项目情况" count={`${all.length} 件事，点一下看依据`}>
      {all.length > SEARCH_FROM && (
        <input type="search" value={word} onChange={event => setWord(event.target.value)} aria-label="在项目情况里搜" placeholder="搜人名、地名、金额" className="mb-2 min-h-11 w-full rounded-lg border border-line bg-paper px-3" />
      )}
      <Group title="说法变过的" rows={changed} />
      <Group title="还没定的" rows={open} />
      <Group title="已经定的" rows={settled} />
      <Group title="不能做的" rows={rules} />
      {!rows.length && <p className="text-soft">没有找到“{word}”。</p>}
    </Section>
  );
}

const matches = ({ now, before }: FactRow, word: string) => !word || [now, ...before].some(fact => `${fact.subject}${fact.statement}${fact.who ?? ""}`.includes(word));

function Group({ title, rows }: { title: string; rows: FactRow[] }) {
  const [all, setAll] = useState(false);
  // 先放几件，其余的点了再看。手机上一屏放不下几行，少放一点
  const first = useWide() ? 8 : 4;
  if (!rows.length) return null;
  return (
    <>
      <h3 className="mt-6 mb-1 font-semibold text-soft first:mt-0">{title} <span className="font-normal">{rows.length} 件</span></h3>
      <ul>{rows.slice(0, all ? undefined : first).map(row => <Row key={row.now.id} row={row} />)}</ul>
      {!all && rows.length > first && <Button look="quiet" onClick={() => setAll(true)}>再看 {rows.length - first} 件</Button>}
    </>
  );
}

function Row({ row: { now, before } }: { row: FactRow }) {
  const { state, open } = useApp();
  const isNew = state.changes.some(change => change.factIds.includes(now.id));
  // 手机上跟在小标题后面，电脑上小标题那栏窄，跟在说法后面
  const marks = <Marks fact={now} isNew={isNew} changed={before.length > 0} />;
  return (
    <li className="flex items-start gap-x-3 border-t border-line">
      <button type="button" className="ledger group min-h-11 min-w-0 flex-1 py-3 text-left" onClick={() => open({ kind: "fact", id: now.id })}>
        <span className="text-soft max-lg:text-sm">{now.subject}<span className="lg:hidden">{marks}</span></span>
        <span className="min-w-0">
          <span className="group-hover:text-main *:decoration-1 *:underline-offset-4 *:group-hover:underline"><Phrases text={now.statement} /></span>
          <span className="max-lg:hidden">{marks}</span>
          {before.map(old => (
            <span key={old.id} className="mt-0.5 block text-sm text-soft">原来：{isDeadPrice(old) ? <s>{old.statement}</s> : old.statement}</span>
          ))}
        </span>
      </button>
      <Button look="faint" className="mt-0.5 lg:mt-1.25" onClick={() => open({ kind: "fact", id: now.id, edit: true })} aria-label={`改：${now.subject}`}>改</Button>
    </li>
  );
}

function Marks({ fact, isNew, changed }: { fact: Fact; isNew: boolean; changed: boolean }) {
  return (
    <span className="ml-2 inline-flex gap-1.5">
      {isNew && <Tag tone="main">刚变</Tag>}
      {/* "还没定的"那一组标题已经说了，不用每行再写一遍 */}
      {fact.status === "待确认" && changed && <Tag tone="soon">待确认</Tag>}
      {fact.status === "已过时" && <Tag tone="late">已过时</Tag>}
      {fact.confirmedByUser && <Tag tone="soft">你改过</Tag>}
    </span>
  );
}
