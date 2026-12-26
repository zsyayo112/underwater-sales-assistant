"use client";
// 做完一件事以后，下面冒出来的一句话，带一个能反悔的按钮
import { useEffect, useRef } from "react";
import { useApp } from "./app-context";
import { Button, useWide } from "./ui";
import type { Toast } from "./use-assistant";

/** high：放到上面去。手机上聊天开着时，最下面是最后一句和它的按钮，不能盖住 */
export function ToastBar({ high = false }: { high?: boolean }) {
  const { toast, setToast, close } = useApp();
  const wide = useWide();
  const box = useRef<HTMLDivElement>(null);
  // 放到最上层，手机上面板开着时也看得见
  useEffect(() => box.current?.showPopover?.(), [toast]);
  function press({ onPage, press: go }: NonNullable<Toast["button"]>) {
    setToast(null);
    if (onPage && !wide) close();
    return go();
  }
  return (
    <div role="status">
      {toast && (
        <div ref={box} popover="manual" className={`fixed inset-x-5 ${high ? "top-[calc(12dvh+4rem)] bottom-auto" : "top-auto bottom-[calc(5.5rem+var(--covered))]"} mx-auto flex w-fit max-w-[36rem] items-center gap-x-4 rounded-lg border border-line-strong bg-ink px-4 py-2.5 text-sm text-wash shadow-menu lg:top-auto lg:right-auto lg:bottom-[calc(2rem+var(--covered))] lg:left-[calc(3rem+var(--side))] lg:mx-0 print:hidden`}>
          <p className="min-w-0">{toast.text}</p>
          {toast.button && <Button look="quiet" className="font-semibold text-inherit!" onClick={() => press(toast.button!)}>{toast.button.label}</Button>}
        </div>
      )}
    </div>
  );
}
