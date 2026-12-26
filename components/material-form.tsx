"use client";
// 加材料、改材料。粘贴文字或者选文件，是什么由代码猜；两个页面同时改了同一份，让林可选留哪一份
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import type { AddMaterial } from "@/src/shared/api";
import type { Material, MaterialKind } from "@/src/shared/types";
import { RequestError } from "./api";
import { useApp } from "./app-context";
import { guessKind } from "./guess-kind";
import { useHalfDone } from "./half-done";
import { fromInput, toInput } from "./time";
import { Button, FIELD, useWide } from "./ui";
import { KIND_NAMES } from "./words";

/**
 * kind 是 null，表示存的时候再猜。加材料时，title 是选的那个文件的名字，没选文件就空着；fileText 是从文件里读出来的字。
 * version 是从第几版开始改的：改到一半页面会重新取数据，照那时的版本存，就把别处刚改的悄悄盖掉了。
 */
type Input = Omit<AddMaterial, "projectId" | "kind"> & { kind: MaterialKind | null; version?: number; fileText?: string; anyProject?: boolean };
const KINDS: MaterialKind[] = ["chat", "note", "recording", "sheet", "document", "other"];

/** 后端一次最多收 10 MB，超了会直接断开，看着像断网，所以先在这里说清楚。文件外面还要包一层，留一点余地 */
const MOST_BYTES = 10 * 1024 * 1024 - 2_000;

const inputOf = ({ kind, title, time, by, text, version }: Material): Input => ({ kind, title, time, by, text, version });

export function MaterialForm({ material }: { material: Material | null }) {
  const { state, act, open, close, back, start, setToast } = useApp();
  const { value: input, change: update, finish } = useHalfDone<Input>(`material/${material?.id ?? "新的"}`, material ? inputOf(material) : { kind: null, title: "", time: state.now, by: null, text: "" });
  const [conflict, setConflict] = useState<Material | null>(null);

  async function save(version = input.version) {
    const { time, text } = input;
    const by = input.by?.trim() || null;
    const kind = input.kind ?? guessKind(text, { fileName: input.title, by });
    // 没有名字就按"类型：谁"来，和助手自带的材料一个样子
    const title = input.title.trim() || [KIND_NAMES[kind], by].filter(Boolean).join("：");
    const values = { kind, time, by, text, title };
    const saved = await act(async backend => {
      if (!material || version === undefined) return backend.addMaterial({ ...values, projectId: input.anyProject ? null : state.projectId });
      try {
        return await backend.editMaterial(material.id, { version, patch: values });
      } catch (error) {
        if (!(error instanceof RequestError && error.current)) throw error;
        setConflict(error.current);
        return null;
      }
    });
    if (!saved) return;
    finish();
    close();
    if (material) return setToast({ text: "改好了", button: { label: "重新整理", press: start } });
    setToast({ text: "加好了", button: { label: "再加一份", press: () => open({ kind: "material", id: null }) } });
  }

  if (conflict) return <Conflict mine={input.text} theirs={conflict.text} onKeepMine={() => save(conflict.version)} onKeepTheirs={() => { finish(); close(); }} />;

  return (
    <form action={() => save()} className="space-y-4">
      {material
        ? <textarea required aria-label="原文" value={input.text} onChange={event => update({ text: event.target.value })} rows={14} className={`${FIELD} py-2`} />
        : <PasteOrPick text={input.text} fileName={input.title} fileText={input.fileText} onChange={update} />}
      {material && <Field label="名字"><input value={input.title} maxLength={100} onChange={event => update({ title: event.target.value })} className={FIELD} /></Field>}
      {material && <PickKind kind={input.kind} onPick={kind => update({ kind })} />}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_13.25rem]">
        <Field label="谁发的"><input value={input.by ?? ""} maxLength={50} onChange={event => update({ by: event.target.value })} className={FIELD} /></Field>
        <Field label="什么时候"><input type="datetime-local" value={toInput(input.time)} onChange={event => update({ time: fromInput(event.target.value) })} className={FIELD} /></Field>
      </div>
      {!material && (
        <label className="flex min-h-11 items-center gap-2 text-sm text-ink">
          {/* 用 defaultChecked：没存上时浏览器会把表单还原，用 checked 的话，看着像没勾，存的却是勾了的。PickKind 里也一样 */}
          <input type="checkbox" defaultChecked={input.anyProject} onChange={event => update({ anyProject: event.target.checked })} className="size-4.5 accent-main" />
          不确定是哪个项目
        </label>
      )}
      <div className="flex gap-2.5">
        <Button type="submit" look="main">{material ? "存好" : "加进去"}</Button>
        {material && <Button onClick={() => { finish(); back(); }}>取消</Button>}
      </div>
    </form>
  );
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="block"><span className="mb-1.5 block text-sm font-medium text-soft lg:text-xs">{label}</span>{children}</label>;

function PickKind({ kind, onPick }: { kind: MaterialKind | null; onPick(kind: MaterialKind): void }) {
  // 原来是图片、项目卡的，也要留一个能选回来的
  const kinds = new Set([...KINDS, ...(kind ? [kind] : [])]);
  return (
    <div role="radiogroup" aria-label="这是什么" className="flex flex-wrap gap-2">
      {[...kinds].map(one => (
        <label key={one} className="flex min-h-11 items-center rounded-md border border-line bg-paper px-3.5 text-sm text-ink shadow-control transition-colors hover:border-line-strong has-checked:border-main has-checked:bg-main-soft has-checked:font-medium has-checked:text-main has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-main lg:min-h-9">
          <input type="radio" name="kind" className="sr-only" defaultChecked={kind === one} onChange={() => onPick(one)} />{KIND_NAMES[one]}
        </label>
      ))}
    </div>
  );
}

/** 一个大框：粘贴，或者选文件，读出来的字也放在框里。选错了能换一个；框里有她写的字，就不能再选，免得盖掉 */
function PasteOrPick({ text, fileName, fileText, onChange }: { text: string; fileName: string; fileText?: string; onChange(patch: Partial<Input>): void }) {
  const { act, setToast } = useApp();
  const [reading, setReading] = useState<string | null>(null);
  const wide = useWide();
  async function read(file: File | undefined) {
    if (!file) return;
    if (file.size > MOST_BYTES) return setToast({ text: "太大了，一次最多 10 MB。" });
    setReading(file.name);
    const result = await act(backend => backend.upload(file));
    if (result) onChange({ title: result.title, text: result.text, fileText: result.text });
    setReading(null);
  }
  return (
    <div className="overflow-hidden rounded-md border border-line bg-paper shadow-control transition-colors hover:border-line-strong has-[textarea:focus]:border-main has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:-outline-offset-1 has-[textarea:focus-visible]:outline-main">
      <textarea
        // 手机上不自动弹键盘，弹出来会盖住"选文件"
        required data-focus={wide || undefined} rows={11} aria-label="原文" placeholder="粘贴微信、便签、录音转写" disabled={reading !== null} value={text}
        onChange={event => onChange({ text: event.target.value, ...(!event.target.value && { title: "" }) })}
        className="block w-full resize-none bg-transparent px-3 pt-2.5 text-base text-ink outline-none max-sm:h-52 lg:text-sm"
      />
      <div role="status" className="flex min-h-11 items-center gap-x-4 border-t border-line bg-surface/60 px-3 text-sm text-soft">
        {reading ? `正在读“${reading}”…` : text && <span className="min-w-0 truncate">{fileName}</span>}
        {!reading && (!text || text === fileText) && (
          <label className="flex min-h-11 shrink-0 cursor-pointer items-center font-medium text-main decoration-main/50 underline-offset-4 hover:underline has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-main">
            <input
              type="file" className="sr-only" accept=".docx,.xlsx,.csv,.txt,.png,.jpg,.jpeg"
              onChange={event => {
                void read(event.target.files?.[0]);
                event.target.value = ""; // 再选同一个文件也要有反应
              }}
            />{text ? "换一个" : "选文件"}
          </label>
        )}
      </div>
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
        别处也改了这份材料，留哪一份？{mine === theirs && "原文一样，不同的是名字、时间，或者已经去掉了。"}
      </p>
      <Version title="你改的" text={mine} other={theirs}><Button look="main" onClick={onKeepMine}>留这份</Button></Version>
      <Version title="别处改的" text={theirs} other={mine}><Button onClick={onKeepTheirs}>留这份</Button></Version>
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
      {/* 按钮挨着标题放，不靠右边：手机上右边会被那个网站的小标签压住 */}
      <div className="mb-2 flex items-center gap-x-4"><h3 className="w-18 text-sm font-semibold text-ink">{title}</h3>{children}</div>
      {text !== other && (
        <div tabIndex={0} role="region" aria-label={title} className="max-h-64 overflow-y-auto rounded-md border border-line bg-wash px-3.5 py-3 text-base leading-relaxed whitespace-pre-wrap text-ink lg:text-sm">
          {!lines.length && <p className="text-soft">比另一份少几行</p>}
          {lines.map(({ line, at, isNew }, index) => (
            <Fragment key={at}>
              {at > (lines[index - 1]?.at ?? -1) + 1 && <p className="text-soft">……</p>}
              <p>{isNew ? <mark className="rounded-xs bg-mark text-ink">{line}</mark> : line || " "}</p>
            </Fragment>
          ))}
        </div>
      )}
    </section>
  );
}
