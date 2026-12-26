"use client";
// 到处都用的小零件：按钮、状态文字、一栏的标题、下拉的选项
import { type ComponentProps, Fragment, type MouseEvent, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useFormStatus } from "react-dom";
import { useNames } from "./app-context";
import { chunks, phrases, widthOf } from "./line-break";
import { cutAtAmounts } from "./words";

const BUTTON = {
  /** 一屏里最该点的那个 */
  main: "bg-main-fill text-on-fill font-medium px-4 shadow-control hover:bg-main-hover active:translate-y-px",
  plain: "border border-line bg-paper text-ink font-medium px-3.5 shadow-control hover:border-line-strong hover:bg-surface active:translate-y-px",
  /** 一行里好几个按钮时用，不抢眼 */
  quiet: "text-main font-medium hover:underline underline-offset-4 decoration-main/50",
  faint: "text-soft hover:text-ink hover:underline underline-offset-4 decoration-line-strong",
  icon: "w-11 text-muted hover:text-ink hover:bg-surface lg:w-9",
};

type ButtonProps = Omit<ComponentProps<"button">, "onClick"> & { look?: keyof typeof BUTTON; onClick?(): unknown };

/** 还没做完时再点没有反应，免得连点做两遍。表单里的"存好"也一样 */
export function Button({ look = "plain", onClick, className = "", ...rest }: ButtonProps) {
  const [pressed, setBusy] = useState(false);
  const { pending } = useFormStatus();
  const busy = pressed || (pending && rest.type === "submit");
  async function press(event: MouseEvent) {
    if (busy) return event.preventDefault();
    setBusy(true);
    try {
      await onClick?.();
    } finally {
      setBusy(false);
    }
  }
  return (
    <button
      type="button" aria-busy={busy} onClick={press} {...rest}
      className={`inline-flex min-h-11 shrink-0 items-center justify-center rounded-md text-sm whitespace-nowrap transition-[color,background-color,border-color,transform] duration-150 lg:min-h-9 ${busy ? "opacity-60" : ""} ${BUTTON[look]} ${className}`}
    />
  );
}

/** 画成 × 的按钮。鼠标停上去能看到名字，读屏软件念的也是它 */
export function Cross({ name, className = "", onClick }: { name: string; className?: string; onClick(): unknown }) {
  return (
    <Button look="icon" title={name} aria-label={name} className={className} onClick={onClick}>
      <svg aria-hidden viewBox="0 0 16 16" className="size-4"><path d="m4 4 8 8m0-8-8 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
    </Button>
  );
}

/** 所有输入框一个样子 */
export const FIELD = "block min-h-11 w-full rounded-md border border-line bg-paper px-3 text-ink shadow-control transition-colors hover:border-line-strong focus:border-main lg:min-h-9 lg:text-sm";

export const Search = ({ name, value, onChange }: { name: string; value: string; onChange(value: string): void }) => (
  <input type="search" aria-label={name} placeholder="搜索" value={value} onChange={event => onChange(event.target.value)} className="min-h-11 w-44 rounded-md border border-line bg-paper px-3 text-ink shadow-control transition-colors hover:border-line-strong focus:border-main lg:min-h-9 lg:w-52 lg:text-sm" />
);

/** 文字多长，框就多高，不用在小框里上下滚 */
export function GrowingText({ value, onChange, className = "", ...rest }: Omit<ComponentProps<"textarea">, "onChange"> & { value: string; onChange(value: string): void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!box.current) return;
    box.current.style.height = "auto";
    box.current.style.height = `${box.current.scrollHeight + 2}px`;
  }, [value]);
  return <textarea ref={box} rows={1} {...rest} value={value} onChange={event => onChange(event.target.value)} className={`${FIELD} resize-none py-1.5 ${className}`} />;
}

const TAG = { late: "border-late-line bg-late-soft text-late", soon: "border-soon-line bg-soon-soft text-soon", soft: "border-line bg-surface text-soft" };

/** 状态：颜色旁边一定有文字 */
export function Tag({ tone, children }: { tone: keyof typeof TAG; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-sm border px-1.5 py-0.5 text-xs leading-tight font-medium tabular-nums ${TAG[tone]}`}>{children}</span>;
}

export function Section({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-32 pt-10 lg:pt-12">
      <div className="mb-2 flex min-h-10 flex-wrap items-center justify-between gap-x-4 lg:mb-3">
        <h2 id={`${id}-title`} className="text-base font-semibold tracking-[-0.01em] text-ink">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export const SUMMARY = "cursor-pointer list-none [&::-webkit-details-marker]:hidden";

/** 不常看的收成一行，点开再看 */
export function Folded({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="group/fold border-t border-line">
      <summary className={`${SUMMARY} flex min-h-11 items-center gap-1.5 text-sm font-medium text-soft transition-colors hover:text-ink`}>
        {label}<Chevron className="transition-transform duration-150 group-open/fold:rotate-180" />
      </summary>
      {children}
    </details>
  );
}

/** 窄的手机上，两行放得下这么多字 */
const TWO_LINES = 32;

/** 最多显示两行。太长的点一下看全，用浏览器自带的展开，键盘也能点开 */
export function TwoLines({ text }: { text: string }) {
  if (widthOf(text) <= TWO_LINES) return <Phrases text={text} />;
  return (
    <details className="group/text">
      <summary className={SUMMARY}><span className="line-clamp-2 group-open/text:line-clamp-none"><Phrases text={text} /></span></summary>
    </details>
  );
}

/** 换行只在词和词之间，不把一个词、一个人名拆成两行 */
export function Words({ text }: { text: string }) {
  const parts = chunks(text, useNames());
  return <span className="break-keep">{parts.map((part, index) => <Fragment key={index}>{index > 0 && <wbr />}{part}</Fragment>)}</span>;
}

/**
 * 先在标点后面换行，短句不会断成两截。太长的一句接着前面写，在词和词之间换，免得前面空出一大块。
 * fit 是多长算太长，按字数：正文在手机上一行 19 个字，大标题 13 个
 */
export function Phrases({ text, fit = 18 }: { text: string; fit?: number }) {
  return phrases(text).map((part, index) => <span key={index} className={widthOf(part) <= fit ? "inline-block" : ""}><Words text={part} /></span>);
}

/** 过时的价，只划掉那个数。整句划掉会看不清，"一"字更是直接没了。给了 only，就只划这几个数，单位是元 */
export const Struck = ({ text, only }: { text: string; only?: number[] }) =>
  cutAtAmounts(text).map((part, index) => (part.yuan === undefined || (only && !only.includes(part.yuan!)) ? part.text : <s key={index} className="whitespace-nowrap">{part.text}</s>));

/** 下拉里的一行 */
export const OPTION = "flex w-full min-h-11 flex-col items-start justify-center rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-surface aria-[current=true]:bg-main-soft lg:min-h-9";

/** 按钮下面展开一块。点外面、按 Esc 都会收起来 */
export function Menu({ label, children, align = "left" }: { label: ReactNode; align?: "left" | "right"; children(close: () => void): ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault(); // 只收起这一块，不连外面那层一起关
      setOpen(false);
      box.current?.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div ref={box} className="lg:relative">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="group flex min-h-11 max-w-full items-center gap-1.5 rounded-md text-left transition-colors hover:text-main lg:min-h-9">
        {label}<Chevron className={`transition-transform duration-150 ${open ? "rotate-180 text-main" : ""}`} />
      </button>
      {open && (
        <div className={`absolute inset-x-5 top-full z-40 mt-1.5 max-h-[70dvh] overflow-y-auto rounded-lg border border-line-strong bg-paper p-1.5 shadow-menu lg:inset-x-auto lg:w-96 ${align === "right" ? "lg:right-0" : "lg:left-0"}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function Chevron({ className = "" }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 12 12" className={`size-3 shrink-0 text-muted ${className}`}>
      <path d="M2 4.5 6 8.5 10 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const WIDE = "(min-width: 64rem)";
function watchWide(changed: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}
/** 屏幕够不够宽，能不能左右两栏。和样式里的 lg 是同一条线 */
export const useWide = () => useSyncExternalStore(watchWide, () => window.matchMedia(WIDE).matches, () => true);

/**
 * 滚到某一栏。不用 scrollIntoView：嵌在别的网站里时，它会把外面那个网页也推着滚，手机上推上去就拉不回来了。
 * 要不要平滑滚动写在样式里，这样"减少动态效果"也管得到它。
 */
export function jumpTo(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  const space = Number.parseFloat(getComputedStyle(target).scrollMarginTop);
  window.scrollTo({ top: window.scrollY + target.getBoundingClientRect().top - space });
}
