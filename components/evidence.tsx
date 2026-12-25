"use client";
// 看依据：上面写结论和原话，下面是那份材料的原文，把那句话标出来，并滚动到它
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Fact, Quote } from "@/src/shared/types";
import { useApp } from "./app-context";
import { formatTime } from "./time";
import { Button, Phrases, Tag } from "./ui";
import { findSource, isDeadPrice, sourceTitle, startLabel } from "./words";

export function FactEvidence({ id, edit }: { id: string; edit: boolean }) {
  const { state, openNext } = useApp();
  const [editing, setEditing] = useState(edit);
  const fact = state.facts.find(one => one.id === id);
  if (!fact) return <Gone />;
  const before = state.facts.filter(old => old.replacedBy === fact.id);
  const after = state.facts.find(one => one.id === fact.replacedBy);
  const sources = fact.quotes.map(quote => ({ quote, label: sourceTitle(state, quote.materialId) }));
  return (
    <Evidence sources={sources}>
      {editing ? <FactEditor fact={fact} onDone={() => setEditing(false)} /> : (
        <>
          <p className={`text-lg ${fact.status === "已过时" ? "text-soft" : ""}`}>{isDeadPrice(fact) ? <s>{fact.statement}</s> : <Phrases text={fact.statement} />}</p>
          <Status fact={fact} />
          <p className="text-sm text-soft"><Phrases text={aboutWho(fact)} /></p>
          {after && <OtherVersion name="现在" fact={after} onOpen={() => openNext({ kind: "fact", id: after.id })} />}
          {before.map(old => <OtherVersion key={old.id} name="原来" fact={old} onOpen={() => openNext({ kind: "fact", id: old.id })} />)}
          <Button onClick={() => setEditing(true)}>这条不对，改一下</Button>
        </>
      )}
    </Evidence>
  );
}

function aboutWho(fact: Fact): string {
  const from = [fact.who ? `${fact.who}说的` : "听不出是谁说的", fact.time && formatTime(fact.time)].filter(Boolean).join("，");
  return `${from}。${fact.audience.length ? `可以告诉${fact.audience.join("、")}。` : "只给你看，先别跟客户说。"}`;
}

function OtherVersion({ name, fact, onOpen }: { name: string; fact: Fact; onOpen(): void }) {
  return (
    <button type="button" onClick={onOpen} className="block min-h-11 w-full border-l-2 border-line py-1 pl-3 text-left hover:border-main">
      <span className="text-soft">{name}：</span>{isDeadPrice(fact) ? <s className="text-soft">{fact.statement}</s> : fact.statement}{" "}
      <span className="whitespace-nowrap text-main">看依据</span>
    </button>
  );
}

function Status({ fact }: { fact: Fact }) {
  if (fact.confirmedByUser) return <p className="text-sm"><Tag tone="soft">你改过</Tag> 以你改的为准，旧材料盖不掉它。</p>;
  if (fact.status === "待确认") return <p className="text-sm"><Tag tone="soon">待确认</Tag> {fact.reason}</p>;
  if (fact.status === "已过时") return <p className="text-sm"><Tag tone="late">不能再用</Tag> {fact.reason}</p>;
  return null;
}

const CHOICES: { status: Fact["status"]; label: string }[] = [
  { status: "有效", label: "现在就按这个" },
  { status: "待确认", label: "还没定" },
  { status: "已过时", label: "不能再用" },
];

function FactEditor({ fact, onDone }: { fact: Fact; onDone(): void }) {
  const { state, act, setToast } = useApp();
  async function save(form: FormData) {
    const statement = String(form.get("statement")).trim();
    const status = form.get("status") as Fact["status"];
    if (!statement) return;
    if (!(await act(backend => backend.editFact(fact.id, { statement, status })))) return;
    setToast({ text: `改好了，以后以你改的为准。要让待办和消息跟着变，点“${startLabel(state)}”。` });
    onDone();
  }
  return (
    <form action={save} className="space-y-3">
      <textarea name="statement" data-focus autoFocus aria-label={fact.subject} defaultValue={fact.statement} rows={3} maxLength={500} className="block w-full rounded-xl border border-main bg-paper px-4 py-3" />
      <div className="flex flex-wrap gap-x-5">
        {CHOICES.map(({ status, label }) => (
          <label key={status} className="flex min-h-11 items-center gap-2 lg:min-h-9">
            <input type="radio" name="status" value={status} defaultChecked={status === fact.status} className="size-5 accent-main" />{label}
          </label>
        ))}
      </div>
      <div className="flex gap-3"><Button type="submit" look="main">存好</Button><Button onClick={onDone}>不改了</Button></div>
    </form>
  );
}

export function TodoEvidence({ id }: { id: string }) {
  const { state } = useApp();
  const todo = state.todos.find(one => one.id === id);
  if (!todo) return <Gone />;
  // 靠好几条结论时，每条先放一句原话，免得一上来就是一大串
  const facts = todo.factIds.map(factId => state.facts.find(fact => fact.id === factId)).filter(fact => fact !== undefined);
  const each = facts.length > 1 ? 1 : 5;
  const sources = facts.flatMap(({ quotes, subject }) => quotes.slice(0, each).map(quote => ({ quote, label: `${subject}，${sourceTitle(state, quote.materialId)}` })));
  return <Evidence sources={sources}><p><Phrases text={todo.why} /></p></Evidence>;
}

export function SourceEvidence({ materialId, quote }: { materialId: string; quote: string | null }) {
  const { state } = useApp();
  const source = findSource(state, materialId);
  if (!source) return <Gone />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {source.about && <p className="right-x pb-2 text-sm text-soft">{source.about}</p>}
      <SourceText text={source.text} quotes={quote ? [quote] : []} active={quote} />
    </div>
  );
}

const Gone = () => <p className="right-x pb-8">这一条已经不在了，可能是材料去掉以后撤掉的。</p>;

function Evidence({ sources, children }: { sources: { quote: Quote; label: string }[]; children: ReactNode }) {
  const { state } = useApp();
  const [at, setAt] = useState(0);
  const current = (sources[at] ?? sources[0])?.quote;
  const source = current ? findSource(state, current.materialId) : null;
  const inSame = sources.map(({ quote }) => quote).filter(quote => quote.materialId === current?.materialId).map(quote => quote.text);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 这两块不跟着滚，手机上右边让开那个网站的小标签 */}
      <div className="right-x space-y-2 pb-3 max-lg:framed:pr-20">{children}</div>
      <ul className="right-x max-h-[38%] max-lg:framed:pr-20 shrink-0 overflow-y-auto border-t border-line py-2">
        {sources.map(({ quote, label }, index) => (
          <li key={index}>
            <button type="button" aria-pressed={index === at} onClick={() => setAt(index)} className={`-mx-2 min-h-11 w-[calc(100%+1rem)] rounded-lg px-2 py-1.5 text-left ${index === at ? "bg-main-soft" : "hover:bg-wash"}`}>
              <span className="block font-semibold">「{quote.text}」</span>
              <span className="block text-sm text-soft">{label}</span>
            </button>
          </li>
        ))}
      </ul>
      {source
        ? <SourceText key={current?.materialId} text={source.text} quotes={inSame} active={current?.text ?? null} />
        : <p className="right-x border-t border-line py-4 text-soft">这份材料已经去掉了，看不到原文。</p>}
    </div>
  );
}

function SourceText({ text, quotes, active }: { text: string; quotes: string[]; active: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    const mark = box.current?.querySelector<HTMLElement>("[data-active]");
    if (!box.current || !mark) return;
    // 刚打开时直接跳到那句话，之后再换才慢慢滚过去。只滚这个框，不带着整个页面滚
    box.current.scrollTo({ top: mark.offsetTop - box.current.clientHeight / 3, behavior: first.current ? "instant" : "auto" });
    first.current = false;
  }, [active]);
  const missing = active !== null && !text.includes(active);
  return (
    <div ref={box} tabIndex={0} role="region" aria-label="原文" className="relative min-h-40 flex-1 overflow-y-auto right-x scroll-smooth border-t border-line bg-wash py-4">
      {missing && <p className="mb-3"><Tag tone="soon">原文里找不到这句了</Tag> 材料后来改过，重新整理一遍就会更新。</p>}
      <p className="whitespace-pre-wrap">
        {split(text, quotes).map((part, index) => part.quote === null ? part.text : (
          <mark key={index} data-active={part.quote === active || undefined} className={`rounded-sm bg-mark text-ink ${part.quote === active ? "font-semibold" : ""}`}>{part.text}</mark>
        ))}
      </p>
    </div>
  );
}

interface Part { text: string; quote: string | null }

/** 把原文切成一段一段，是原话的那几段标出来。两句原话有重叠时，后一句从前一句结尾接着标 */
function split(text: string, quotes: string[]): Part[] {
  const found = quotes.map(quote => ({ quote, start: text.indexOf(quote) })).filter(one => one.start >= 0).sort((a, b) => a.start - b.start);
  const parts: Part[] = [];
  let end = 0;
  for (const { quote, start } of found) {
    const from = Math.max(start, end);
    const to = start + quote.length;
    if (to <= from) continue;
    parts.push({ text: text.slice(end, from), quote: null }, { text: text.slice(from, to), quote });
    end = to;
  }
  return [...parts, { text: text.slice(end), quote: null }];
}
