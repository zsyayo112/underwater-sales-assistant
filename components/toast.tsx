"use client";
// 做完一件事以后，下面冒出来的一句话，带一个能反悔的按钮
import { useEffect, useRef } from "react";
import { useApp } from "./app-context";
import { Button, useWide } from "./ui";
import type { Toast } from "./use-assistant";

const STAY = 7000;

export function ToastBar() {
  const { toast, setToast, close } = useApp();
  const wide = useWide();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!toast) return;
    // 放到最上层，手机上面板开着时也看得见
    box.current?.showPopover?.();
    const timer = setTimeout(() => setToast(null), STAY);
    return () => clearTimeout(timer);
  }, [toast, setToast]);
  function press({ onPage, press: go }: NonNullable<Toast["button"]>) {
    setToast(null);
    if (onPage && !wide) close();
    return go();
  }
  return (
    <div role="status">
      {toast && (
        <div ref={box} popover="manual" className="fixed inset-x-5 top-auto bottom-[calc(6rem+var(--covered))] mx-auto flex w-fit max-w-[36rem] items-center gap-x-5 rounded-xl bg-ink px-5 py-2.5 text-wash shadow-lg lg:right-auto lg:bottom-[calc(2rem+var(--covered))] lg:left-[calc(3rem+var(--side))] lg:mx-0 print:hidden">
          <p className="min-w-0">{toast.text}</p>
          {toast.button && <Button look="quiet" className="font-semibold text-inherit!" onClick={() => press(toast.button!)}>{toast.button.label}</Button>}
        </div>
      )}
    </div>
  );
}
