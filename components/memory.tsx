"use client";
// 记忆：认识的人、林可的习惯。点一个人看出处，也在那里改；习惯能去掉、能恢复
import { type ReactNode, useState } from "react";
import type { Habit, Person } from "@/src/shared/types";
import { useApp } from "./app-context";
import { Evidence } from "./evidence";
import { filledIn, type HalfDone, useHalfDone } from "./half-done";
import { Button, Cross, FIELD, Tag } from "./ui";

export function Memory() {
  return <div className="space-y-8"><People /><Habits /></div>;
}

function Block({ title, children }: { title: string; children?: ReactNode }) {
  return <section><h3 className="mb-2 text-sm font-semibold tracking-[0.04em] text-soft lg:text-xs lg:tracking-[0.06em]">{title}</h3>{children}</section>;
}

function People() {
  const { state, openNext } = useApp();
  const here = state.people.filter(person => person.projectIds.includes(state.projectId));
  return (
    <Block title="认识的人">
      <ul>
        {here.map(person => (
          <li key={person.id} className="border-t border-line">
            <button type="button" className="group min-h-11 w-full py-3 text-left" onClick={() => openNext({ kind: "person", id: person.id })}>
              <b className="font-semibold text-ink transition-colors group-hover:text-main">{person.name}</b><About person={person} />
            </button>
          </li>
        ))}
      </ul>
      {!here.length && <p className="text-sm text-soft">还没有</p>}
    </Block>
  );
}

/** 别的叫法、单位、管什么。拿不准的要写明，她认一下就行 */
const About = ({ person: { aliases, org, role, sure } }: { person: Person }) => (
  <>
    {aliases.length > 0 && <span className="ml-2 text-sm text-soft">{aliases.join("、")}</span>}
    {!sure && <span className="ml-2"><Tag tone="soon">可能不是同一个人</Tag></span>}
    {(org || role) && <span className="mt-0.5 block text-sm text-soft">{[org, role].filter(Boolean).join("，")}</span>}
  </>
);

/** 表单里每一格的字。没填的是空的 */
type Entry = Record<"name" | "aliases" | "org" | "role", string>;

export function PersonEvidence({ id }: { id: string }) {
  const { state } = useApp();
  const person = state.people.find(one => one.id === id);
  const half = useHalfDone<Entry>(`person/${id}`, { name: person?.name ?? "", aliases: person?.aliases.join("、") ?? "", org: person?.org ?? "", role: person?.role ?? "" });
  if (!person) return null;
  return (
    <Evidence quotes={person.quotes}>
      {half.editing ? <PersonEditor person={person} half={half} /> : <><p className="*:first:ml-0"><About person={person} /></p><Button onClick={half.edit}>改</Button></>}
    </Evidence>
  );
}

const FIELDS: [keyof Entry, string][] = [["name", "名字"], ["aliases", "别的叫法"], ["org", "单位"], ["role", "管什么"]];

function PersonEditor({ person, half }: { person: Person; half: HalfDone<Entry> }) {
  const { act } = useApp();
  async function save(form: FormData) {
    const read = (name: string) => String(form.get(name)).trim();
    const patch = { name: read("name") || person.name, aliases: read("aliases").split(/[、，,\s]+/).filter(Boolean).slice(0, 10), org: read("org") || null, role: read("role") || null };
    if (await act(backend => backend.editPerson(person.id, patch))) half.finish();
  }
  return (
    <form action={save} onChange={event => half.change(filledIn<Entry>(event.currentTarget))} className="space-y-2">
      {FIELDS.map(([name, label]) => (
        <label key={name} className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-x-3">
          <span className="text-sm font-medium text-soft lg:text-xs">{label}</span><input name={name} defaultValue={half.value[name]} maxLength={name === "name" ? 50 : 100} className={FIELD} />
        </label>
      ))}
      <div className="flex gap-2.5 pt-1"><Button type="submit" look="main">存好</Button><Button onClick={half.finish}>取消</Button></div>
    </form>
  );
}

function Habits() {
  const { state, act } = useApp();
  const [round, setRound] = useState(0);
  async function add(form: FormData) {
    const text = String(form.get("text")).trim();
    const to = String(form.get("to")) || null;
    if (text && await act(backend => backend.addHabit({ text, to }))) setRound(round + 1);
  }
  const names = [...new Set(state.drafts.map(draft => draft.to))];
  return (
    <Block title="你的习惯">
      <ul>{state.habits.map(habit => <HabitRow key={habit.id} habit={habit} />)}</ul>
      <form key={round} action={add} className="mt-3 flex flex-wrap gap-2">
        <input name="text" required maxLength={200} aria-label="要助手记住的习惯" placeholder="例如：消息里别用感叹号" className={`${FIELD} min-w-0 flex-1 max-sm:basis-full sm:basis-48`} />
        <select name="to" aria-label="对谁这样" className="min-h-11 max-w-full rounded-md border border-line bg-paper px-3 text-ink shadow-control transition-colors hover:border-line-strong focus:border-main lg:min-h-9 lg:text-sm">
          <option value="">对谁都这样</option>
          {names.map(name => <option key={name} value={name}>只对{name}</option>)}
        </select>
        <Button type="submit">记住</Button>
      </form>
    </Block>
  );
}

function HabitRow({ habit }: { habit: Habit }) {
  const { act } = useApp();
  const setRemoved = (removed: boolean) => act(backend => backend.editHabit(habit.id, { removed }));
  return (
    <li className="flex items-center gap-x-4 border-t border-line py-1.5">
      <p className="min-w-0 flex-1 py-2">
        <span className={habit.removed ? "text-soft line-through decoration-soft/60" : ""}>{habit.text}</span>
        {habit.to && <span className="ml-2 text-sm text-soft lg:text-xs">只对{habit.to}</span>}
      </p>
      {habit.removed ? <Button look="quiet" onClick={() => setRemoved(false)}>恢复</Button> : <Cross name={`去掉：${habit.text}`} className="-mr-3" onClick={() => setRemoved(true)} />}
    </li>
  );
}
