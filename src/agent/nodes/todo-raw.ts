// 模型列出来的一条待办：长什么样，说的是谁，一件事里的几条怎么理顺。核对、修改都从这里拿。
import type { z } from "zod";
import type { Fact } from "../../shared/types";
import { isCall, OWNER, type Roster } from "../names";
import { TODOS } from "../prompts";
import type { Table } from "../rules";
import { unique } from "../text";
import type { Toolbox } from "../tools";
import { teamAt } from "./audience";
import type { Merged } from "./merge";
import { isLabel } from "./speakers";

export type Answer = z.infer<typeof TODOS.schema>;
export type Matter = Answer["matters"][number];
/** 模型列的一条待办，加上它说的是哪件事 */
export type RawTodo = Matter["todos"][number] & { what: string; matter: number; /** 几件事合成一条的，还有哪几件 */ also?: number[] };

/** 这条记录写给模型看时的编号，例如 R3 */
export const noOf = (f: Fact, box: Toolbox): string => box.show(f).split(".")[0]!;

export interface GivenTable {
  label: string;
  table: Table;
}

/** 核对模型列的待办时用得到的 */
export interface Basis {
  merged: Merged;
  tables: GivenTable[];
  today: string;
  roster: Roster;
  /** 给它看的全部记录，带编号 */
  known: string;
}

/** 一条待办没写依据，就用这件事的依据 */
export const todosIn = (matters: Matter[]): RawTodo[] => matters.flatMap((m, matter) => tidyMatter(m).map(t => ({ ...t, what: m.what, matter, facts: t.facts.length ? t.facts : m.from })));

/** 写着"准备"，又写了一份要给谁的，要做的其实就是发给他。不改的话，页面上看不出这件事是对谁做的 */
function asSend(t: Matter["todos"][number], what: string): Matter["todos"][number] {
  const write = t.write.find(w => w.kind === "消息") ?? t.write[0];
  const to = t.to ?? write?.via ?? write?.to;
  return t.action === "准备" && to && write ? { ...t, action: "发送", to, title: t.title.includes(to) ? t.title : `发${what}给${to}` } : t;
}

/** 要做的那条"发送"。东西正在准备、又答应了哪天给、也没有在等谁回话的，写成了"在等"也算 */
function findSend(todos: Matter["todos"]) {
  const has = (action: string) => todos.some(t => t.action === action);
  return todos.find(t => t.action === "发送" && (t.state === "要做" || (t.due && has("准备") && !has("等回复"))));
}

/** 做好了再发是一条，另外列的"准备"并进"发送"，连同它要写的内容和依据；还没去问，也谈不上"等回复" */
function tidyMatter({ what, todos }: Matter): Matter["todos"] {
  const send = findSend(todos);
  const prepare = send ? todos.filter(t => t.action === "准备") : [];
  const asking = (to: string | null) => todos.some(t => t.action === "询问" && t.state === "要做" && t.to === to);
  return todos.filter(t => !prepare.includes(t) && !(t.action === "等回复" && asking(t.to)))
    .map(t => (t === send ? { ...t, state: "要做" as const, write: [...t.write, ...prepare.flatMap(p => p.write)], facts: unique([...t.facts, ...prepare.flatMap(p => p.facts)]) } : asSend(t, what)));
}

export const wordsOf = (f: Fact) => `${f.statement}\n${f.quotes.map(q => q.text).join("\n")}`;

/** 写的是编号（"1号"）就等于没认出来 */
export const person = (call: string | null, roster: Roster) => {
  const name = call && isCall(call) && !isLabel(call) ? roster.nameOf(call) : null;
  return name === OWNER ? null : name;
};

/** 标题写着"问研发……""问某姐……"，忘了另外写问谁的，就是问他。不补的话，就不会替她写好这条消息 */
export function askedIn({ action, title }: Pick<RawTodo, "action" | "title">, roster: Roster): string | null {
  const [, whom] = /^(?:去)?问(?:一下|问)?(.+)/.exec(title.trim()) ?? [];
  if (action !== "询问" || !whom) return null;
  return teamAt(whom) ?? roster.mentionedIn(whom).find(name => name !== OWNER && roster.callsOf(name).some(call => whom.startsWith(call))) ?? null;
}

/** 一条给他的消息，要说什么另外写 */
export const messageTo = (to: string): RawTodo["write"][number] => ({ to, via: null, kind: "消息", about: "", sheet: null, columns: null });
