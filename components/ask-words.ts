// 问助手这一块写在页面上的字。
import type { AskView } from "@/src/shared/api";
import type { Fact, Todo } from "@/src/shared/types";
import { deadNumbers, groupOf } from "./words";

/** 一次最多问这么多字，和后端收的一样 */
export const MOST_WORDS = 1000;

/** 几个能直接点的问题，从这个项目的内容里来 */
export function questionIdeas(facts: Fact[], todos: Todo[]): string[] {
  const dead = deadNumbers(facts)[0];
  const waiting = todos.find(todo => groupOf(todo) === "在等");
  return [
    dead ? `${dead.amount}还能用吗？` : null,
    waiting?.waitingFor ? `现在在等${waiting.waitingFor}什么？` : null,
    "哪些话不能跟客户说？",
  ].filter(idea => idea !== null);
}

const short = (text: string, most: number) => ([...text].length > most ? `${[...text].slice(0, most).join("")}…` : text);

/** 等的时候写的那一行：最近查了什么、查到几条 */
export function progressText({ looked, fixing }: AskView, offline: boolean): string {
  if (offline) return "网断了，连上接着等…";
  if (fixing) return "有一处对不上，正在改…";
  const last = looked.at(-1);
  if (!last) return "正在查…";
  const words = `查了“${short(last.words, 20)}”`;
  return last.found ? `${words}，找到 ${last.found} 条…` : `${words}，没找到，换个说法…`;
}

/** 聊天关着时，打开它的那个按钮上写什么。平时是 null */
export function chatNews(asking: AskView | null, hasNews: boolean): string | null {
  if (asking?.state === "在答") return "正在答…";
  if (!hasNews) return null;
  return asking ? "没答成" : "答好了";
}

/** 聊天里的话记成材料时叫什么：用这句话的前十几个字，多记几条也分得清 */
export const titleFrom = (text: string) => short(text.trim().split("\n")[0]!.replace(/[。！？；，]+$/, ""), 16);
