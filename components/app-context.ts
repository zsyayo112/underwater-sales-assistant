"use client";
// 让页面各部分都拿得到数据和动作，不用一层层往下传。
import { createContext, use } from "react";
import type { PageState } from "@/src/shared/api";
import type { useAssistant } from "./use-assistant";

/** 从旁边滑出来的那一块现在放什么 */
export type PanelView =
  | { kind: "fact"; id: string }
  | { kind: "todo"; id: string }
  | { kind: "source"; materialId: string; quote: string | null }
  | { kind: "person"; id: string }
  | { kind: "material"; id: string | null }
  | { kind: "draft" }
  | { kind: "ask" }
  | { kind: "memory" }
  | { kind: "process" };

export interface App extends Omit<ReturnType<typeof useAssistant>, "state"> {
  state: PageState;
  /** 写好的内容里现在看的是哪一份 */
  draftId: string | null;
  /** 只换成这一份 */
  pickDraft(id: string): void;
  /** 换成这一份，并且让林可看得到：手机上从下面升起 */
  showDraft(id: string): void;
  /** 从页面上打开，换掉原来开着的 */
  open(view: PanelView): void;
  /** 从一个面板里再打开一个，关上时能退回来 */
  openNext(view: PanelView): void;
  /** 退回上一个面板，没有上一个就关上 */
  back(): void;
  close(): void;
}

export const AppContext = createContext<App | null>(null);

/** 这个项目里的人名和称呼，换行时不拆开。还没打开项目时一个也没有 */
export const useNames = () => use(AppContext)?.state.people.flatMap(person => [person.name, ...person.aliases]) ?? [];

export function useApp(): App {
  const app = use(AppContext);
  if (!app) throw new Error("useApp 只能在 Workbench 里用");
  return app;
}
