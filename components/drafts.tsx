"use client";
// 写好的消息和资料：一次看一份，能改、能复制。最下面一行写明哪些没写进去、为什么
import { type RefObject, useRef, useState } from "react";
import type { Draft, Sheet } from "@/src/shared/types";
import { useApp } from "./app-context";
import { copyText, printPage } from "./browser";
import { type HalfDone, useHalfDone } from "./half-done";
import { countBlanks, SheetEditor, SheetPreview } from "./sheet";
import { Button, FIELD, GrowingText, Menu, OPTION, Phrases, useWide } from "./ui";
import { draftLabel, draftText, groupOf, isUnwritten, needsFix, stateBefore } from "./words";

/** 电脑上一直在右边，手机上在要做的事下面 */
export function Drafts() {
  const { state, draftId } = useApp();
  const draft = state.drafts.find(one => one.id === draftId);
  return (
    <section id="drafts" aria-label="写好的内容" className="flex min-h-0 flex-1 flex-col gap-y-3 scroll-mt-4 right-x pt-4 pb-8 lg:overflow-y-auto">
      {draft && <><DraftMenu draft={draft} /><DraftView key={draft.id} draft={draft} /></>}
    </section>
  );
}

/** 给谁的，点开能换一份。常常有六七份，排成一排排的会占掉小半屏，所以收在下拉里 */
export function DraftMenu({ draft }: { draft: Draft }) {
  const { state, pickDraft } = useApp();
  const { drafts } = state;
  const name = <span className="min-w-0 truncate text-lg font-semibold tracking-[-0.01em]">{draftLabel(draft, drafts)}</span>;
  if (drafts.length === 1) return <p className="flex min-h-11 items-center">{name}</p>;
  return (
    <div className="relative min-w-0 max-lg:-mx-5 max-lg:px-5">
      <Menu label={name}>
        {close => drafts.map(one => (
          <button key={one.id} type="button" className={OPTION} aria-current={one.id === draft.id} onClick={() => { close(); pickDraft(one.id); }}>
            <span className={one.id === draft.id ? "font-semibold text-main" : ""}>{draftLabel(one, drafts)}</span>
          </button>
        ))}
      </Menu>
    </div>
  );
}

type Content = Pick<Draft, "body" | "sheet">;

export function DraftView({ draft }: { draft: Draft }) {
  const half = useHalfDone<Content>(`draft/${draft.id}`, { body: draft.body, sheet: draft.sheet });
  const [justSaved, setJustSaved] = useState(false);
  const { editing } = half;
  return (
    <div>
      {needsFix(draft) && <Problems draft={draft} />}
      {editing
        ? <Editor draft={draft} half={half} onSaved={() => setJustSaved(true)} />
        : <Reading draft={draft} onEdit={() => { half.edit(); setJustSaved(false); }} />}
      {justSaved && !editing && draft.kind === "消息" && <MakeHabit to={draft.to} onDone={() => setJustSaved(false)} />}
      {draft.leftOut.length > 0 && <LeftOut items={draft.leftOut} />}
    </div>
  );
}

/** 为什么不能直接发。没写出来的，原因里已经说了要她自己写 */
const Problems = ({ draft }: { draft: Draft }) => (
  <div className="mb-3 rounded-lg border border-soon-line bg-soon-soft px-4 py-3 text-sm text-ink">
    {!isUnwritten(draft) && <p className="mb-1 font-semibold text-soon">没通过检查</p>}
    {draft.problems.map((problem, index) => <p key={index}><Phrases text={problem} /></p>)}
  </div>
);

function Reading({ draft, onEdit }: { draft: Draft; onEdit(): void }) {
  const { state, pickDraft } = useApp();
  const box = useRef<HTMLDivElement>(null);
  if (isUnwritten(draft)) return <Button look="main" onClick={onEdit}>自己写</Button>;
  const attached = state.drafts.filter(other => other.sendWith === draft.id);
  return (
    <>
      <div ref={box}>
        {draft.sheet
          ? <SheetPreview draft={draft} sheet={draft.sheet} />
          : <p className="rounded-lg border border-line bg-surface px-4 py-3.5 text-base leading-relaxed whitespace-pre-line text-ink">{draft.body}</p>}
      </div>
      {draft.sheet ? <SheetButtons draft={draft} sheet={draft.sheet} box={box} onEdit={onEdit} /> : <MessageButtons draft={draft} box={box} onEdit={onEdit} />}
      {attached.map(other => (
        <p key={other.id} className="mt-3 text-sm text-soft">附件：<Button look="quiet" onClick={() => pickDraft(other.id)}>{other.title}</Button></p>
      ))}
    </>
  );
}

interface ButtonsProps {
  draft: Draft;
  /** 显示这份内容的那一块。不让复制时，替她把里面的字选中 */
  box: RefObject<HTMLDivElement | null>;
  onEdit(): void;
}

/** 还有空格子时，最该点的是去填；都填好了，是存成 PDF 发出去 */
function SheetButtons({ draft, sheet, box, onEdit }: ButtonsProps & { sheet: Sheet }) {
  const { setToast } = useApp();
  const blanks = countBlanks(sheet);
  const { copied, copy } = useCopy(draft, box);
  const print = () => {
    if (!printPage(draft.title)) setToast({ text: "这里存不了 PDF", button: { label: "复制表格", press: copy } });
  };
  return (
    <div className="mt-3.5 flex flex-wrap gap-2.5">
      {blanks > 0 && <Button look="main" onClick={onEdit}>填 {blanks} 格</Button>}
      <Button look={blanks || needsFix(draft) ? "plain" : "main"} onClick={print}>存成 PDF</Button>
      <Button onClick={copy}>{copied ? "已复制" : "复制"}</Button>
      {!blanks && <Button look={needsFix(draft) ? "main" : "plain"} onClick={onEdit}>改</Button>}
    </div>
  );
}

function useCopy(draft: Draft, box: ButtonsProps["box"]) {
  const { setToast } = useApp();
  const wide = useWide();
  const [copied, setCopied] = useState(false);
  async function copy() {
    if (await copyText(draftText(draft))) return setCopied(true);
    window.getSelection()?.selectAllChildren(box.current!);
    setToast({ text: wide ? "没复制成，请按 Ctrl+C" : "没复制成，请长按文字复制" });
  }
  return { copied, copy };
}

/** 复制以后顺手把这件事勾掉，不用再回去找。复制按钮一直在第一个，连点两下也不会误点成"勾掉" */
function MessageButtons({ draft, box, onEdit }: ButtonsProps) {
  const { state, act, close, setToast } = useApp();
  const { copied, copy } = useCopy(draft, box);
  const todo = state.todos.find(one => one.draftId === draft.id && groupOf(one) === "要做");
  async function finish() {
    const before = stateBefore(todo!, state.todos);
    const saved = await act(backend => backend.editTodo(todo!.id, { state: "已解决" }));
    if (!saved) return;
    close();
    setToast({ text: "勾掉了", button: { label: "恢复", press: () => act(backend => backend.editTodo(todo!.id, { state: before })) } });
  }
  return (
    <div className="mt-3.5 flex flex-wrap gap-2.5">
      <Button look={(copied && todo) || needsFix(draft) ? "plain" : "main"} onClick={copy}><span role="status">{copied ? "已复制" : "复制"}</span></Button>
      {copied && todo && <Button look="main" onClick={finish}>发了，勾掉</Button>}
      <Button look={needsFix(draft) && !copied ? "main" : "plain"} onClick={onEdit}>改</Button>
    </div>
  );
}

function Editor({ draft, half, onSaved }: { draft: Draft; half: HalfDone<Content>; onSaved(): void }) {
  const { act } = useApp();
  const { body, sheet } = half.value;
  const setBody = (next: string) => half.change({ body: next });
  // 清空了再存，助手写的就找不回来了
  const isEmpty = !sheet && !body.trim();
  async function save() {
    if (!(await act(backend => backend.editDraft(draft.id, sheet ? { body, sheet } : { body })))) return;
    half.finish();
    onSaved();
  }
  return (
    <div>
      {sheet
        ? <SheetEditor sheet={sheet} title={draft.title} onChange={next => half.change({ sheet: next })}><GrowingText maxLength={5000} value={body} onChange={setBody} /></SheetEditor>
        : <GrowingText autoFocus maxLength={5000} aria-label="消息" value={body} onChange={setBody} className="rounded-lg! border-main px-4 py-3.5 text-base! leading-relaxed" />}
      <div className="mt-3.5 flex gap-2.5">
        <Button look="main" disabled={isEmpty} className="disabled:opacity-60" onClick={save}>存好</Button>
        <Button onClick={half.finish}>取消</Button>
      </div>
    </div>
  );
}

/** 林可点头了才算习惯，助手不自己猜 */
function MakeHabit({ to, onDone }: { to: string; onDone(): void }) {
  const { act, setToast } = useApp();
  async function keep(form: FormData) {
    const text = String(form.get("text")).trim();
    if (!text) return;
    if (await act(backend => backend.addHabit({ text, to }))) {
      setToast({ text: "记住了" });
      onDone();
    }
  }
  return (
    <form action={keep} className="mt-4 rounded-lg border border-main-line bg-main-soft px-4 py-3.5">
      <label className="text-sm font-semibold text-ink" htmlFor="habit">以后给{to}都照这样吗？</label>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <input id="habit" name="text" maxLength={200} placeholder="例如：写短一点" className={FIELD} />
        <Button type="submit" look="main">以后都这样</Button>
        <Button onClick={onDone}>只改这次</Button>
      </div>
    </form>
  );
}

/** 故意没写进去的，只给林可看，免得她以为漏了，自己又加回去 */
const LeftOut = ({ items }: { items: Draft["leftOut"] }) => (
  <p className="mt-4 border-t border-line pt-3 text-sm leading-relaxed text-soft">
    没写：{items.map(({ what, why }, index) => <span key={index} className="inline-block">{what}（{why}）{index < items.length - 1 && "、"}</span>)}
  </p>
);
