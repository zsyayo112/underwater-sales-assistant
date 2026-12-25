"use client";
// 助手记住了什么：这个项目、认识的人、林可的习惯。每条有出处，能改、能去掉、能恢复
import { type ReactNode, useState } from "react";
import type { Habit, Person } from "@/src/shared/types";
import { useApp } from "./app-context";
import { formatTime, toMs } from "./time";
import { Button, FIELD, jumpTo, Tag, useWide } from "./ui";
import { factRows, sourceTitle } from "./words";

export function Memory() {
  return <div className="space-y-9"><ThisProject /><People /><Habits /></div>;
}

function Block({ title, note, children }: { title: string; note: string; children?: ReactNode }) {
  return (
    <section>
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="text-sm text-soft">{note}</p>
      {children}
    </section>
  );
}

function ThisProject() {
  const { state, close } = useApp();
  const wide = useWide();
  const old = state.facts.filter(fact => fact.status === "已过时").length;
  const go = () => { if (!wide) close(); jumpTo("facts"); };
  return (
    <Block title="这个项目" note={`记着 ${factRows(state.facts).length} 件事，另有 ${old} 个旧说法标成了过时，不会再拿来用。`}>
      {state.facts.length > 0 && <Button look="quiet" onClick={go}>去看项目情况</Button>}
    </Block>
  );
}

function People() {
  const { state } = useApp();
  const { people, projects, projectId } = state;
  const here = people.filter(person => person.projectIds.includes(projectId));
  return (
    <Block title="认识的人" note={`同一个人有几种叫法，助手认得出是一个人。${projects.length > 1 ? "别的项目的事不会带过来。" : ""}`}>
      <ul className="mt-2">{here.map(person => <PersonRow key={person.id} person={person} />)}</ul>
      {!here.length && <p className="mt-2 text-soft">这个项目还没有。</p>}
    </Block>
  );
}

function PersonRow({ person }: { person: Person }) {
  const { state, openNext } = useApp();
  const [editing, setEditing] = useState(false);
  const elsewhere = state.projects.filter(project => project.id !== state.projectId && person.projectIds.includes(project.id));
  if (editing) return <li className="border-t border-line py-4"><PersonEditor person={person} onDone={() => setEditing(false)} /></li>;
  return (
    <li className="border-t border-line py-3">
      <div className="flex items-start justify-between gap-x-4">
        <div className="min-w-0">
          <p><b>{person.name}</b>{person.aliases.length > 0 && <span className="ml-2 text-soft">也叫 {person.aliases.join("、")}</span>} {!person.sure && <Tag tone="soon">拿不准是不是同一个人</Tag>}</p>
          <p className="text-soft">{[person.org ?? "材料里没写单位", person.role].filter(Boolean).join("，")}</p>
          {elsewhere.length > 0 && <p className="text-sm text-soft">也在：{elsewhere.map(project => project.name).join("、")}</p>}
        </div>
        <Button look="faint" className="-mt-2" aria-label={`改：${person.name}`} onClick={() => setEditing(true)}>改</Button>
      </div>
      {person.quotes.slice(0, 2).map(({ materialId, text }, index) => (
        <button key={index} type="button" className="mt-1 block min-h-11 w-full border-l-2 border-line py-1 pl-3 text-left text-sm hover:border-main lg:min-h-0" onClick={() => openNext({ kind: "source", materialId, quote: text })}>
          「{text}」<span className="block text-soft">{sourceTitle(state, materialId)}</span>
        </button>
      ))}
    </li>
  );
}

function PersonEditor({ person, onDone }: { person: Person; onDone(): void }) {
  const { act } = useApp();
  async function save(form: FormData) {
    const read = (name: string) => String(form.get(name)).trim();
    const patch = { name: read("name") || person.name, aliases: read("aliases").split(/[、，,\s]+/).filter(Boolean).slice(0, 10), org: read("org") || null, role: read("role") || null };
    if (await act(backend => backend.editPerson(person.id, patch))) onDone();
  }
  const fields = [["name", "名字", person.name], ["aliases", "别的叫法", person.aliases.join("、")], ["org", "单位", person.org ?? ""], ["role", "管什么", person.role ?? ""]] as const;
  return (
    <form action={save} className="space-y-2">
      {fields.map(([name, label, value]) => (
        <label key={name} className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-x-3">
          <span className="text-soft">{label}</span><input name={name} defaultValue={value} maxLength={name === "name" ? 50 : 100} className={FIELD} />
        </label>
      ))}
      <div className="flex gap-3 pt-1"><Button type="submit" look="main">存好</Button><Button onClick={onDone}>不改了</Button></div>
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
    <Block title="你的习惯" note="你点过“以后都这样”的才会记。材料里写的“以后都……”不算。">
      <ul className="mt-2">{state.habits.map(habit => <HabitRow key={habit.id} habit={habit} />)}</ul>
      <form key={round} action={add} className="mt-3 flex flex-wrap gap-2">
        <input name="text" required maxLength={200} aria-label="要助手记住的习惯" placeholder="例如：消息里别用感叹号" className={`${FIELD} min-w-0 flex-1 basis-48`} />
        <select name="to" aria-label="对谁这样" className="min-h-11 max-w-full rounded-lg border border-line bg-paper px-3 lg:min-h-10">
          <option value="">对谁都这样</option>
          {names.map(name => <option key={name} value={name}>只对{name}</option>)}
        </select>
        <Button type="submit">记住</Button>
      </form>
    </Block>
  );
}

function HabitRow({ habit }: { habit: Habit }) {
  const { now, act } = useApp();
  // "现在"拨到过去以后，点头的时间会比"现在"还晚，就不写
  const when = toMs(habit.confirmedAt) <= now ? formatTime(habit.confirmedAt) : "";
  return (
    <li className="flex items-start justify-between gap-x-4 border-t border-line py-3">
      <div className="min-w-0">
        <p className={habit.removed ? "text-soft line-through" : ""}>{habit.text}</p>
        <p className="text-sm text-soft">{habit.to ? `只对${habit.to}` : "对谁都这样"}，{when} 你点头的</p>
      </div>
      <Button look={habit.removed ? "quiet" : "faint"} className="-mt-2" onClick={() => act(backend => backend.editHabit(habit.id, { removed: !habit.removed }))}>{habit.removed ? "恢复" : "去掉"}</Button>
    </li>
  );
}
