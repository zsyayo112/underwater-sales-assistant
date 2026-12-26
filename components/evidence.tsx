"use client";
// 依据：上面是结论和原话，下面是那份材料的原文，把那句话标出来，并滚动到它
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Fact, Quote } from "@/src/shared/types";
import { useApp } from "./app-context";
import { filledIn, type HalfDone, useHalfDone } from "./half-done";
import { formatTime } from "./time";
import { Button, Phrases, Struck, Tag } from "./ui";
import { findSource, isDeadPrice, isFromElsewhere, sourceTitle } from "./words";

type Saying = Pick<Fact, "statement" | "status">;

export function FactEvidence({ id }: { id: string }) {
  const { state, openNext } = useApp();
  const fact = state.facts.find(one => one.id === id);
  const half = useHalfDone<Saying>(`fact/${id}`, { statement: fact?.statement ?? "", status: fact?.status ?? "有效" });
  if (!fact) return <Gone />;
  const before = state.facts.filter(old => old.replacedBy === fact.id && old.status === "已过时");
  const after = state.facts.find(one => one.id === fact.replacedBy);
  // 同一件事还有别的说法没定下来，要能点过去看，不然不知道该按哪个
  const others = state.facts.filter(one => one.subject === fact.subject && one.status !== "已过时" && one.id !== fact.id && one.id !== after?.id);
  return (
    <Evidence quotes={fact.quotes}>
      {half.editing ? <FactEditor fact={fact} half={half} /> : (
        <>
          <p className={`text-base font-medium leading-relaxed ${fact.status === "已过时" ? "text-soft" : "text-ink"}`}>{isDeadPrice(fact) ? <Struck text={fact.statement} /> : <Phrases text={fact.statement} />}</p>
          <Status fact={fact} replaced={after !== undefined} />
          <p className="text-sm tabular-nums text-soft"><Phrases text={aboutWho(fact)} /></p>
          {after && <OtherVersion name="现在" fact={after} onOpen={() => openNext({ kind: "fact", id: after.id })} />}
          {others.map(one => <OtherVersion key={one.id} name={one.status === "有效" ? "现在" : "还没定"} fact={one} onOpen={() => openNext({ kind: "fact", id: one.id })} />)}
          {before.map(old => <OtherVersion key={old.id} name="原来" fact={old} onOpen={() => openNext({ kind: "fact", id: old.id })} />)}
          <Button onClick={half.edit}>改</Button>
        </>
      )}
    </Evidence>
  );
}

/** 谁说的、什么时候、能告诉谁。听不出是谁说的，"待确认"后面已经写了原因 */
function aboutWho(fact: Fact): string {
  const from = [fact.who, fact.time && formatTime(fact.time)].filter(Boolean).join("，");
  const tell = fact.audience.length ? `可以告诉${fact.audience.join("、")}` : "先别跟客户说";
  return [from, tell].filter(Boolean).join("。");
}

function OtherVersion({ name, fact, onOpen }: { name: string; fact: Fact; onOpen(): void }) {
  return (
    <button type="button" onClick={onOpen} className="block min-h-11 w-full border-l-2 border-line py-1.5 pr-2 pl-3 text-left text-sm text-ink transition-colors hover:border-main hover:bg-surface/60">
      <span className="text-soft">{name}：</span>{isDeadPrice(fact) ? <Struck text={fact.statement} /> : fact.statement}
    </button>
  );
}

/** 有了新说法，下面那句"现在"就是原因，不写两遍 */
function Status({ fact, replaced }: { fact: Fact; replaced: boolean }) {
  if (fact.status === "待确认") return <p className="text-sm"><Tag tone="soon">待确认</Tag> {fact.reason}</p>;
  if (fact.status === "已过时") return <p className="text-sm"><Tag tone="late">不能再用</Tag> {!replaced && fact.reason}</p>;
  return fact.confirmedByUser && <p className="text-sm"><Tag tone="soft">你改过</Tag></p>;
}

const CHOICES: { status: Fact["status"]; label: string }[] = [
  { status: "有效", label: "现在就按这个" },
  { status: "待确认", label: "还没定" },
  { status: "已过时", label: "不能再用" },
];

function FactEditor({ fact, half }: { fact: Fact; half: HalfDone<Saying> }) {
  const { act, start, setToast } = useApp();
  async function save(form: FormData) {
    const statement = String(form.get("statement")).trim();
    const status = form.get("status") as Fact["status"];
    if (!statement) return;
    if (!(await act(backend => backend.editFact(fact.id, { statement, status })))) return;
    setToast({ text: "改好了", button: { label: "重新整理", press: start, onPage: true } });
    half.finish();
  }
  return (
    <form action={save} onChange={event => half.change(filledIn<Saying>(event.currentTarget))} className="space-y-3">
      <textarea name="statement" data-focus autoFocus aria-label={fact.subject} defaultValue={half.value.statement} rows={3} maxLength={500} className="block w-full rounded-md border border-main bg-paper px-3.5 py-2.5 text-base text-ink shadow-control lg:text-sm" />
      <div className="flex flex-wrap gap-x-5 text-sm">
        {CHOICES.map(({ status, label }) => (
          <label key={status} className="flex min-h-11 items-center gap-2 lg:min-h-9">
            <input type="radio" name="status" value={status} defaultChecked={status === half.value.status} className="size-4.5 accent-main" />{label}
          </label>
        ))}
      </div>
      <div className="flex gap-2.5"><Button type="submit" look="main">存好</Button><Button onClick={half.finish}>取消</Button></div>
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
  return <Evidence quotes={facts.flatMap(({ quotes }) => quotes.slice(0, each))} />;
}

/** 一份材料的原文。要改也在这里 */
export function SourceEvidence({ materialId, quote }: { materialId: string; quote: string | null }) {
  const { state, openNext } = useApp();
  const source = findSource(state, materialId);
  if (!source) return <Gone />;
  const canEdit = state.materials.some(material => material.id === materialId && !material.removed && !isFromElsewhere(state, material));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {(source.about || canEdit) && (
        <div className="right-x flex items-center justify-between gap-x-4 py-2.5 max-lg:framed:pr-20">
          <p className="text-sm tabular-nums text-soft lg:text-xs">{source.about}</p>
          {canEdit && <Button onClick={() => openNext({ kind: "material", id: materialId })}>改</Button>}
        </div>
      )}
      <SourceText text={source.text} quotes={quote ? [quote] : []} active={quote} />
    </div>
  );
}

const Gone = () => <p className="right-x pt-4 pb-8">这一条已经撤掉了</p>;

export function Evidence({ quotes, children }: { quotes: Quote[]; children?: ReactNode }) {
  const { state } = useApp();
  const [at, setAt] = useState(0);
  const current = quotes[at] ?? quotes[0];
  const source = current ? findSource(state, current.materialId) : null;
  const inSame = quotes.filter(quote => quote.materialId === current?.materialId).map(quote => quote.text);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 屏幕矮的时候，上面这块自己滚，至少留四成给原文，一打开就看得到标出来的那句。正在改的时候先让她看全要改的 */}
      <div className={`shrink-0 overflow-y-auto ${children ? "max-h-3/5 has-[form]:max-h-full" : "max-h-[38%]"}`}>
        {/* 手机上右边让开那个网站的小标签 */}
        {children && <div className="right-x space-y-2.5 pt-4 pb-3 max-lg:framed:pr-20">{children}</div>}
        <ul className={`right-x py-2 max-lg:framed:pr-20 ${children ? "border-t border-line" : ""}`}>
          {quotes.map((quote, index) => (
            <li key={index}>
              <button type="button" aria-pressed={index === at} onClick={() => setAt(index)} className={`-mx-2.75 min-h-11 w-[calc(100%+1.375rem)] rounded-md border px-2.5 py-2 text-left transition-colors ${index === at ? "border-main-line bg-main-soft" : "border-transparent hover:bg-surface"}`}>
                <span className="block text-sm font-medium text-ink">「{quote.text}」</span>
                <span className="mt-0.5 block text-sm text-soft lg:text-xs">{sourceTitle(state, quote.materialId)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {current && (source
        ? <SourceText key={current.materialId} text={source.text} quotes={inSame} active={current.text} />
        : <p className="right-x border-t border-line py-4 text-sm text-soft">这份材料已经去掉了</p>)}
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
    <div ref={box} tabIndex={0} role="region" aria-label="原文" className="relative min-h-0 flex-1 overflow-y-auto right-x scroll-smooth border-t border-line bg-wash py-4 text-base leading-relaxed text-ink -outline-offset-2 first:border-t-0 lg:text-sm">
      {missing && <p className="mb-3"><Tag tone="soon">原文改过，找不到这句了</Tag></p>}
      <p className="whitespace-pre-wrap">
        {split(text, quotes).map((part, index) => part.quote === null ? part.text : (
          <mark key={index} data-active={part.quote === active || undefined} className={`rounded-xs bg-mark px-0.5 text-ink ${part.quote === active ? "font-semibold" : ""}`}>{part.text}</mark>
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
