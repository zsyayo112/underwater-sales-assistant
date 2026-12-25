"use client";
// 加材料、改材料。能粘贴文字，也能传文件；两个页面同时改了同一份，让林可选留哪一份
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import type { AddMaterial } from "@/src/shared/api";
import type { Material, MaterialKind } from "@/src/shared/types";
import { RequestError } from "./api";
import { useApp } from "./app-context";
import { fromInput, toInput } from "./time";
import { Button, FIELD } from "./ui";
import { KIND_NAMES, startLabel } from "./words";

type Input = Omit<AddMaterial, "projectId">;
const KINDS: MaterialKind[] = ["chat", "note", "recording", "sheet", "document", "other"];

/** 没存就关掉的内容先留着，再打开时还在。每个项目各留各的，免得放错项目 */
const unsaved = new Map<string, Input>();

export function MaterialForm({ material }: { material: Material | null }) {
  const { state, act, open, close, setToast } = useApp();
  const [input, setInput] = useState<Input>(material ?? unsaved.get(state.projectId) ?? { kind: "chat", title: "", time: state.now, by: null, text: "" });
  const [anyProject, setAnyProject] = useState(false);
  const [conflict, setConflict] = useState<Material | null>(null);
  const update = (patch: Partial<Input>) => {
    const next = { ...input, ...patch };
    setInput(next);
    if (!material) unsaved.set(state.projectId, next);
  };

  async function save(version = material?.version) {
    const { kind, time, text } = input;
    const by = input.by?.trim() || null;
    // 没起名字就按"类型：谁"来，和助手自带的材料一个样子
    const title = input.title.trim() || [KIND_NAMES[kind], by].filter(Boolean).join("：");
    const values = { kind, time, by, text, title };
    const saved = await act(async backend => {
      if (!material || version === undefined) return backend.addMaterial({ ...values, projectId: anyProject ? null : state.projectId });
      try {
        return await backend.editMaterial(material.id, { version, patch: values });
      } catch (error) {
        if (!(error instanceof RequestError && error.current)) throw error;
        setConflict(error.current);
        return null;
      }
    });
    if (!saved) return;
    close();
    if (material) return setToast({ text: `改好了。点“${startLabel(state)}”，看哪些会跟着变。` });
    unsaved.delete(state.projectId);
    setToast({ text: `加好了。都加完了再点“${startLabel(state)}”。`, button: { label: "再加一份", press: () => open({ kind: "material", id: null }) } });
  }

  if (conflict) return <Conflict mine={input.text} theirs={conflict.text} onKeepMine={() => save(conflict.version)} onKeepTheirs={() => { close(); setToast({ text: "留下了别处改的那一份。" }); }} />;

  return (
    <form action={() => save()} className="space-y-5">
      {!material && <PickFile onRead={update} />}
      <Field label={material ? "原文" : "或者把文字粘贴到这里"}>
        <textarea required value={input.text} onChange={event => update({ text: event.target.value })} rows={material ? 14 : 8} placeholder={material ? "" : "微信、便签、录音转写、邮件都行，不用整理"} className="block w-full rounded-lg border border-line bg-paper px-3 py-2" />
      </Field>
      <fieldset>
        <legend className="mb-1 font-semibold">这是什么</legend>
        <div className="flex flex-wrap gap-2">
          {[...new Set([...KINDS, input.kind])].map(kind => (
            <label key={kind} className="flex min-h-11 items-center rounded-lg border border-line px-4 has-checked:border-main has-checked:bg-main-soft has-checked:font-semibold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-main lg:min-h-10">
              <input type="radio" name="kind" className="sr-only" checked={input.kind === kind} onChange={() => update({ kind })} />{KIND_NAMES[kind]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_14rem]">
        <Field label="谁发的" hint="认不出是谁说的话，会先标成“待确认”。"><input value={input.by ?? ""} maxLength={50} onChange={event => update({ by: event.target.value })} className={FIELD} /></Field>
        <Field label="什么时候的"><input type="datetime-local" value={toInput(input.time)} onChange={event => update({ time: fromInput(event.target.value) })} className={FIELD} /></Field>
      </div>
      <Field label="起个名字（可以不填）"><input value={input.title} maxLength={100} onChange={event => update({ title: event.target.value })} className={FIELD} /></Field>
      {!material && (
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={anyProject} onChange={event => setAnyProject(event.target.checked)} className="size-5 accent-main" />
          不确定是哪个项目的，让助手来分
        </label>
      )}
      <div className="flex gap-3"><Button type="submit" look="main">{material ? "存好" : "加进去"}</Button><Button onClick={close}>{material ? "不改了" : "先不加"}</Button></div>
    </form>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="block"><span className="mb-1 block font-semibold">{label}</span>{children}{hint && <span className="mt-1 block text-sm text-soft">{hint}</span>}</label>;
}

function PickFile({ onRead }: { onRead(patch: Partial<Input>): void }) {
  const { act } = useApp();
  const [name, setName] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  async function read(file: File | undefined) {
    if (!file) return;
    setDone(false);
    setName(file.name);
    const result = await act(backend => backend.upload(file));
    if (result) onRead(result);
    setName(result ? file.name : null);
    setDone(result !== null);
  }
  return (
    <div>
      <label className="flex min-h-14 cursor-pointer items-center justify-center rounded-lg border border-dashed border-soft px-4 text-center hover:border-main hover:text-main has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-main">
        <input type="file" className="sr-only" accept=".docx,.xlsx,.csv,.txt,.png,.jpg,.jpeg" onChange={event => read(event.target.files?.[0])} />
        <span className="min-w-0"><b>选一个文件</b><span className="text-soft">　Word、Excel、图片、文本</span></span>
      </label>
      <p role="status" className="mt-1 text-sm text-soft">
        {name && (done ? `“${name}”读好了，文字在下面，看一眼对不对，有错直接改。` : `正在读“${name}”…`)}
      </p>
    </div>
  );
}

function Conflict({ mine, theirs, onKeepMine, onKeepTheirs }: { mine: string; theirs: string; onKeepMine(): unknown; onKeepTheirs(): unknown }) {
  const notice = useRef<HTMLParagraphElement>(null);
  // 刚才点的"存好"在最下面，要把她带回最上面，先看到出了什么事
  useEffect(() => notice.current?.focus(), []);
  return (
    <div className="space-y-5">
      <p ref={notice} tabIndex={-1} role="alert" className="outline-none">
        你改的时候，别处也改了这份材料。留哪一份？{mine === theirs ? "原文一样，不同的是名字、时间，或者别处已经把它去掉了。" : "下面只写不一样的地方。"}
      </p>
      <Version title="你改的" text={mine} other={theirs}><Button look="main" onClick={onKeepMine}>留我改的</Button></Version>
      <Version title="别处改的" text={theirs} other={mine}><Button onClick={onKeepTheirs}>留别处改的</Button></Version>
    </div>
  );
}

/** 只留下不一样的行，和它上下各一行。录音转写很长，全放出来就找不到改了哪 */
function differences(text: string, other: string) {
  const otherLines = new Set(other.split("\n"));
  const lines = text.trimEnd().split("\n").map((line, at) => ({ line, at, isNew: !otherLines.has(line) }));
  return lines.filter(({ at }) => [at - 1, at, at + 1].some(near => lines[near]?.isNew));
}

function Version({ title, text, other, children }: { title: string; text: string; other: string; children: ReactNode }) {
  const lines = differences(text, other);
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-4"><h3 className="font-semibold">{title}</h3>{children}</div>
      {text !== other && (
        <div tabIndex={0} role="region" aria-label={title} className="max-h-64 overflow-y-auto rounded-lg bg-wash px-4 py-3 whitespace-pre-wrap">
          {!lines.length && <p className="text-soft">比另一份少了几行，没有多写什么。</p>}
          {lines.map(({ line, at, isNew }, index) => (
            <Fragment key={at}>
              {at > (lines[index - 1]?.at ?? -1) + 1 && <p className="text-soft">（{index ? "中间" : "前面"}一样，省略）</p>}
              <p>{isNew ? <mark className="bg-mark text-ink">{line}</mark> : line || " "}</p>
            </Fragment>
          ))}
        </div>
      )}
    </section>
  );
}
