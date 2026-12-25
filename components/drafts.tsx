"use client";
// 写好的内容：一次看一份，能改、能复制。下面写明哪些没写进去、为什么
import { type RefObject, useRef, useState } from "react";
import type { Draft, Sheet } from "@/src/shared/types";
import { useApp } from "./app-context";
import { copyText, printPage } from "./browser";
import { countBlanks, SheetEditor, SheetPreview } from "./sheet";
import { describeDue } from "./time";
import { Button, FIELD, GrowingText, Menu, OPTION, Phrases, Tag, Words } from "./ui";
import { draftLabel, draftText, groupOf, isUnwritten, messageFor, needsFix, todoOf } from "./words";

export function Drafts() {
  return (
    <section id="drafts" aria-labelledby="drafts-title" className="flex min-h-0 flex-1 flex-col scroll-mt-4 right-x pt-8 pb-8 lg:overflow-y-auto lg:pt-7">
      <h2 id="drafts-title" className="text-xl font-semibold">写好的内容</h2>
      <DraftPicker />
    </section>
  );
}

/** 上面写着是给谁的，点开能换一份。电脑上在右边，手机上点"看消息"升起来的也是它 */
export function DraftPicker() {
  const { state, draftId } = useApp();
  const draft = state.drafts.find(one => one.id === draftId);
  if (!draft) return <p className="mt-3 text-soft">{state.lastRunAt ? "这次没有要发的消息。" : "整理好以后，给每个人的消息会放在这里，看过再发。"}</p>;
  return (
    <>
      <DraftMenu draft={draft} />
      <DraftView key={draft.id} draft={draft} />
    </>
  );
}

/** 常常有六七份，排成一排排的会占掉小半屏，收在一个下拉里，和上面"换项目"一个样子 */
function DraftMenu({ draft }: { draft: Draft }) {
  const { state, pickDraft } = useApp();
  const { drafts } = state;
  const name = <span className="min-w-0 truncate font-semibold">{draftLabel(draft, drafts)}</span>;
  if (drafts.length === 1) return <p className="flex min-h-11 items-center">{name}</p>;
  return (
    <div className="relative max-lg:-mx-5 max-lg:px-5">
      <Menu label={<>{name}<span className="shrink-0 text-sm text-soft">共 {drafts.length} 份，换一份</span></>}>
        {close => drafts.map(one => (
          <button key={one.id} type="button" className={OPTION} aria-current={one.id === draft.id} onClick={() => { close(); pickDraft(one.id); }}>
            <span className={one.id === draft.id ? "font-semibold text-main" : ""}>{draftLabel(one, drafts)}</span>
            <SendTo draft={one} />
          </button>
        ))}
      </Menu>
    </div>
  );
}

function DraftView({ draft }: { draft: Draft }) {
  const [editing, setEditing] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  return (
    <div>
      <div className="mb-2"><SendTo draft={draft} /></div>
      {draft.status === "要林可看" && <Problems draft={draft} />}
      {editing
        ? <Editor draft={draft} onDone={saved => { setEditing(false); setJustSaved(saved); }} />
        : <Reading draft={draft} onEdit={() => setEditing(true)} />}
      {justSaved && !editing && draft.kind === "消息" && <MakeHabit to={draft.to} onDone={() => setJustSaved(false)} />}
      {draft.leftOut.length > 0 && <LeftOut items={draft.leftOut} />}
    </div>
  );
}

/** 什么时候发、要不要请人转交。都没有就不写，给谁的上面已经有了 */
function SendTo({ draft }: { draft: Draft }) {
  const { state, now } = useApp();
  const todo = todoOf(draft, state);
  const due = todo?.due && groupOf(todo) === "要做" ? describeDue(todo.due, now) : null;
  const parts = [draft.via && `给${draft.to}看，先发给${draft.via}，请他转交`, due && (due.urgency === "过期" ? due.left : `${due.when}发`)].filter(Boolean);
  return parts.length > 0 && <span className="text-sm text-soft"><Phrases text={parts.join("，")} /></span>;
}

function Problems({ draft }: { draft: Draft }) {
  // 她改过的，检查可能是改之前做的，也可能是材料变了以后又查的，这句话两种情况都对
  const title = isUnwritten(draft) ? "这份没写出来，要你自己写" : needsFix(draft) ? "这份没通过检查，改好再发" : "检查时发现这几处，看过再发";
  return (
    <div className="mb-3 rounded-lg bg-soon-soft px-4 py-3">
      <p className="font-semibold">{title}</p>
      <ul className="mt-1 list-disc pl-5">{draft.problems.map((problem, index) => <li key={index}><Phrases text={problem} /></li>)}</ul>
    </div>
  );
}

function Reading({ draft, onEdit }: { draft: Draft; onEdit(): void }) {
  const { state, pickDraft } = useApp();
  const box = useRef<HTMLDivElement>(null);
  if (isUnwritten(draft)) return <Button look="main" onClick={onEdit}>自己写</Button>;
  const together = state.drafts.filter(other => messageFor(other, state.drafts)?.id === draft.id);
  return (
    <>
      <div ref={box}>
        {draft.sheet
          ? <SheetPreview draft={draft} sheet={draft.sheet} />
          : <p className="rounded-xl bg-wash px-5 py-4 whitespace-pre-line">{draft.body}</p>}
      </div>
      {draft.sheet ? <SheetButtons draft={draft} sheet={draft.sheet} box={box} onEdit={onEdit} /> : <MessageButtons draft={draft} box={box} onEdit={onEdit} />}
      {together.map(other => (
        <p key={other.id} className="mt-3">
          要一起发的附件：<Button look="quiet" onClick={() => pickDraft(other.id)}>{other.title}</Button>
        </p>
      ))}
      {draft.status === "可以用" && <p className="mt-3 text-sm text-soft">{draft.editedByUser ? "你改过，以你改的为准。" : `检查过：没有${[draft.to, draft.via].filter(Boolean).join("和")}不该看的，也没有多答应的事。`}</p>}
    </>
  );
}

interface ButtonsProps {
  draft: Draft;
  /** 显示这份内容的那一块。不让复制时，替她把里面的字选中 */
  box: RefObject<HTMLDivElement | null>;
  onEdit(): void;
}

/** 还有空格子时，先让她去填；都填好了，最该点的是存成 PDF 发出去 */
function SheetButtons({ draft, sheet, box, onEdit }: ButtonsProps & { sheet: Sheet }) {
  const { setToast } = useApp();
  const blanks = countBlanks(sheet);
  const { copied, copy } = useCopy(draft, box);
  const print = () => {
    if (!printPage(draft.title)) setToast({ text: "这里打不开打印。可以先复制表格，粘贴到 Word 或 Excel 里再打印。" });
  };
  return (
    <>
      {blanks > 0 && <p className="mt-3"><Tag tone="soon">还有 {blanks} 格没填</Tag> 填好再发。</p>}
      <div className="mt-3 flex flex-wrap gap-3">
        {blanks > 0 && <Button look="main" onClick={onEdit}>去填</Button>}
        <Button look={blanks || needsFix(draft) ? "plain" : "main"} onClick={print}>打印或存成 PDF</Button>
        <Button onClick={copy}>{copied ? "复制好了" : "复制表格"}</Button>
        {!blanks && <Button look={needsFix(draft) ? "main" : "plain"} onClick={onEdit}>改一改</Button>}
      </div>
    </>
  );
}

function useCopy(draft: Draft, box: ButtonsProps["box"]) {
  const { setToast } = useApp();
  const [copied, setCopied] = useState(false);
  async function copy() {
    if (await copyText(draftText(draft))) return setCopied(true);
    window.getSelection()?.selectAllChildren(box.current!);
    setToast({ text: "浏览器不让复制。文字已经选中了，手机上长按它再点“复制”，电脑上按 Ctrl+C。" });
  }
  return { copied, copy };
}

/** 复制以后顺手把这件事勾掉，不用再回去找。复制按钮一直在第一个，连点两下也不会误点成"勾掉" */
function MessageButtons({ draft, box, onEdit }: ButtonsProps) {
  const { state, act, close, setToast } = useApp();
  const { copied, copy } = useCopy(draft, box);
  const todo = state.todos.find(one => one.draftId === draft.id && groupOf(one) === "要做");
  async function finish() {
    const saved = await act(backend => backend.editTodo(todo!.id, { state: "已解决" }));
    if (!saved) return;
    close();
    setToast({ text: `勾掉了“${todo!.title}”。`, button: { label: "恢复", press: () => act(backend => backend.editTodo(todo!.id, { state: "要做" })) } });
  }
  return (
    <>
      <div className="mt-3 flex flex-wrap gap-3">
        <Button look={(copied && todo) || needsFix(draft) ? "plain" : "main"} onClick={copy}>{copied ? "再复制一次" : "复制这条消息"}</Button>
        {copied && todo && <Button look="main" onClick={finish}>已经发了，勾掉</Button>}
        <Button look={needsFix(draft) && !copied ? "main" : "plain"} onClick={onEdit}>改一改</Button>
      </div>
      <p role="status">{copied && <span className="mt-2 block">复制好了，可以去粘贴了。</span>}</p>
    </>
  );
}

function Editor({ draft, onDone }: { draft: Draft; onDone(saved: boolean): void }) {
  const { act } = useApp();
  const [body, setBody] = useState(draft.body);
  const [sheet, setSheet] = useState<Sheet | null>(draft.sheet);
  async function save() {
    const saved = await act(backend => backend.editDraft(draft.id, sheet ? { body, sheet } : { body }));
    if (saved) onDone(true);
  }
  return (
    <div>
      {sheet
        ? <SheetEditor sheet={sheet} title={draft.title} onChange={setSheet}><GrowingText maxLength={5000} value={body} onChange={setBody} /></SheetEditor>
        : <GrowingText autoFocus maxLength={5000} aria-label="消息" value={body} onChange={setBody} className="rounded-xl border-main px-5 py-4" />}
      <div className="mt-4 flex gap-3">
        <Button look="main" onClick={save}>存好</Button>
        <Button onClick={() => onDone(false)}>不改了</Button>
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
      setToast({ text: `记住了，以后给${to}写消息都照这样。` });
      onDone();
    }
  }
  return (
    <form action={keep} className="mt-4 rounded-xl bg-main-soft px-5 py-4">
      <label className="font-semibold" htmlFor="habit">存好了。以后给{to}写消息都照这样吗？</label>
      <p className="text-sm text-soft">写一句要助手记住的，不写就只改这一次。</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <input id="habit" name="text" maxLength={200} placeholder="例如：写短一点" className={FIELD} />
        <Button type="submit" look="main">以后都这样</Button>
        <Button onClick={onDone}>只改这次</Button>
      </div>
    </form>
  );
}

/** 原因写在前面、粗一点，扫一眼就知道哪些话不能说。冒号后面是细说的，放到下一行 */
function LeftOut({ items }: { items: Draft["leftOut"] }) {
  const [all, setAll] = useState(false);
  return (
    <div className="mt-6 border-t border-line pt-4">
      <h3 className="font-semibold text-soft">故意没写的 <span className="font-normal">{items.length} 条，只给你看</span></h3>
      <ul className="mt-2 space-y-3">
        {items.slice(0, all ? undefined : 3).map(({ what, why }, index) => {
          const [reason = "", ...detail] = why.split("：");
          return (
            <li key={index}>
              <b>{reason.replace(/。$/, "")}</b>：<Words text={what} />
              {detail.length > 0 && <span className="block text-sm text-soft"><Phrases text={detail.join("：")} /></span>}
            </li>
          );
        })}
      </ul>
      {!all && items.length > 3 && <Button look="quiet" onClick={() => setAll(true)}>再看 {items.length - 3} 条</Button>}
    </div>
  );
}
