"use client";
// 项目情况：一件事一行，现在怎么说、原来怎么说。整行能点，点开看依据，也在那里改
import { useState } from "react";
import { useApp } from "./app-context";
import { hasWords } from "./find";
import { Button, Phrases, Search, Section, Struck, Tag, useWide } from "./ui";
import { type FactRow, factRows, isDeadPrice } from "./words";

const SEARCH_FROM = 25;

export function Facts() {
  const { state } = useApp();
  const [word, setWord] = useState("");
  if (!state.facts.length) return null;
  const all = factRows(state.facts);
  const rows = all.filter(row => matches(row, word));
  const isRule = ({ now }: FactRow) => now?.rule ?? false;
  return (
    <Section id="facts" title="项目情况" aside={all.length > SEARCH_FROM && <Search name="在项目情况里搜" value={word} onChange={setWord} />}>
      <List rows={rows.filter(row => !isRule(row)).toSorted((a, b) => order(a) - order(b))} />
      {rows.some(isRule) && <h3 className="mt-6 mb-1 font-semibold">要守的</h3>}
      <List rows={rows.filter(isRule)} />
      {!rows.length && <p className="text-soft">没有找到</p>}
    </Section>
  );
}

const matches = ({ now, before }: FactRow, word: string) => [now, ...before].some(fact => fact && hasWords(`${fact.subject}${fact.statement}${fact.who ?? ""}`, word));

/** 变过的、没定的最容易说错，放前面；只剩旧说法的放最后 */
function order({ now, before }: FactRow): number {
  if (!now) return 3;
  if (before.length) return 0;
  return now.status === "待确认" ? 1 : 2;
}

/** 先放几件，其余的点了再看。手机上一屏放不下几行，少放一点 */
function List({ rows }: { rows: FactRow[] }) {
  const [all, setAll] = useState(false);
  const first = useWide() ? 8 : 5;
  return (
    <>
      <ul>{rows.slice(0, all ? undefined : first).map(row => <Row key={row.subject} row={row} />)}</ul>
      {!all && rows.length > first && <Button look="quiet" onClick={() => setAll(true)}>再看 {rows.length - first} 件</Button>}
    </>
  );
}

function Row({ row: { subject, now, before } }: { row: FactRow }) {
  const { open } = useApp();
  // 还没定的另一种说法，可能比现在的更新，不能写成"原来"
  const [old, unsure] = [before.filter(fact => fact.status === "已过时"), before.filter(fact => fact.status !== "已过时")];
  return (
    <li className="border-t border-line">
      <button type="button" className="ledger group min-h-11 w-full py-3 text-left" onClick={() => open({ kind: "fact", id: (now ?? before[0]!).id })}>
        <span className="flex flex-wrap content-start items-center gap-x-2 text-soft max-lg:text-sm">
          {subject}
          {now?.status === "待确认" && <Tag tone="soon">待确认</Tag>}
          {now?.confirmedByUser && <Tag tone="soft">你改过</Tag>}
        </span>
        <span className="min-w-0">
          {now && <span className="group-hover:text-main"><Phrases text={now.statement} /></span>}
          {unsure.map(fact => <span key={fact.id} className="block"><Tag tone="soon">待确认</Tag> <Phrases text={fact.statement} /></span>)}
          {/* "原来"两个字不能省：两种说法上下挨着，看错了就会报错价、跑错地方 */}
          {old.map(fact => <span key={fact.id} className="block text-sm text-soft">原来：{isDeadPrice(fact) ? <Struck text={fact.statement} /> : fact.statement}</span>)}
        </span>
      </button>
    </li>
  );
}
