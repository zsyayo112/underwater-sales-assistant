// 最上面那句大字写什么。助手整理时写好的那句，说的事勾掉了就不能再挂着
import type { PageState } from "@/src/shared/api";
import type { Todo } from "@/src/shared/types";
import { sentences } from "./line-break";
import { groupOf, sortTodos } from "./words";

const NOTHING = "现在没有要做的事。";
/** 像到这个程度，才算说的是同一件事 */
const ALIKE = 0.3;

const pairs = (text: string) => {
  const chars = [...text.replace(/[^\p{L}\p{N}]/gu, "")];
  return new Set(chars.slice(1).map((char, index) => chars[index]! + char));
};

/** 两句话有多少相邻的两个字是一样的，0 到 1。"把样例发给贺工"和"发样例给贺工"这样换了说法的也认得出 */
function alike(a: string, b: string): number {
  const [one, other] = [pairs(a), pairs(b)];
  return (2 * [...one].filter(pair => other.has(pair)).length) / (one.size + other.size || 1);
}

/** 助手没写这句话说的是哪条待办，所以挑最像的那条。都不像就是 undefined */
function aboutWhich(sentence: string, todos: Todo[]): Todo | undefined {
  const [best] = todos.map(todo => ({ todo, score: alike(sentence, todo.title) })).sort((a, b) => b.score - a.score);
  return best && best.score >= ALIKE ? best.todo : undefined;
}

const isClosed = (todo: Todo) => ["已解决", "去掉的"].includes(groupOf(todo));

/** 说的事办完了的那句去掉，把下一件要做的顶上来；都办完了就直说 */
export function headlineOf({ headline, todos }: Pick<PageState, "headline" | "todos">): string {
  const open = sortTodos(todos.filter(todo => !isClosed(todo)));
  const next = open.find(todo => groupOf(todo) === "要做");
  if (headline === null) return next?.title ?? open[0]?.title ?? NOTHING;
  if (todos.length && !open.length) return NOTHING;

  const all = sentences(headline).map(text => ({ text, about: aboutWhich(text, todos) }));
  const left = all.filter(({ about }) => !about || !isClosed(about));
  if (left.length === all.length) return headline;
  const isSaid = left.some(({ about }) => about && groupOf(about) === "要做");
  return [...(next && !isSaid ? [`${next.title}。`] : []), ...left.map(({ text }) => text)].join("") || NOTHING;
}
