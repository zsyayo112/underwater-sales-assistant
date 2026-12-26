"use client";
// 改到一半、还没存的字先留着：手机上碰一下面板外面就关了，电脑上点一下别的就换走了，回来要还在。整个网页刷新才没有。
import { useState, useSyncExternalStore } from "react";
import { useApp } from "./app-context";

const kept = new Map<string, unknown>();
const watchers = new Set<() => void>();

function put(key: string, value: unknown) {
  if (value === undefined) kept.delete(key);
  else kept.set(key, value);
  for (const tell of watchers) tell();
}

function watch(changed: () => void) {
  watchers.add(changed);
  return () => { watchers.delete(changed); };
}

/** 恢复示例、删掉项目以后，这个项目里改到一半的也不要了 */
export function dropHalfDone(projectId: string): void {
  for (const key of [...kept.keys()].filter(key => key.startsWith(`${projectId}/`))) put(key, undefined);
}

/**
 * 改一样东西。what 写明改的是哪一样，saved 是现在存着的样子。
 * 改了又改回原样就不算改到一半，免得助手后来写了新的，打开看到的还是旧的。
 */
export function useHalfDone<T extends object>(what: string, saved: T) {
  const key = `${useApp().state.projectId}/${what}`;
  const half = useSyncExternalStore(watch, () => kept.get(key) as T | undefined, () => undefined);
  const [opened, setOpened] = useState(half !== undefined);
  return {
    editing: opened || half !== undefined,
    value: half ?? saved,
    edit: () => setOpened(true),
    change(patch: Partial<T>) {
      const next = { ...saved, ...(kept.get(key) as T | undefined), ...patch };
      put(key, JSON.stringify(next) === JSON.stringify(saved) ? undefined : next);
    },
    /** 存好了，或者不改了 */
    finish() {
      put(key, undefined);
      setOpened(false);
    },
  };
}

export type HalfDone<T extends object> = ReturnType<typeof useHalfDone<T>>;

/** 整张表单现在填了什么。每一格没填过时放 value 里的，这样没存上也不会变回原来的 */
export const filledIn = <T extends object>(form: HTMLFormElement) => Object.fromEntries(new FormData(form)) as Partial<T>;
