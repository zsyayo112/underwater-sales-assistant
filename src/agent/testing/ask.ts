// 测试用的提问台：三条记录、一份聊天，回答由测试写。例子都是编的，不是程序的一部分。
import type { AnswerInput, Caller } from "../../shared/contracts";
import type { Fact, Material } from "../../shared/types";
import { answer } from "../answer";
import { fakeGate, type FakeOptions, type FakeRequest, type Reply } from "../fake";
import { openLookup } from "../lookup";
import { OWNER } from "../names";

export const PRODUCT = "标准包有主机和线缆\n声呐要另外选配";
export const chat: Material = {
  id: "m", projectId: "p", kind: "chat", title: "微信：周工", time: "2026-01-05T09:00:00+08:00", by: "周工", origin: "user", removed: false, version: 1, addedAt: "2026-01-05",
  text: "先检查东段，西段以后再说\n东段的价是两万一，周四前给\n上回说的三万五不算了",
};
export const fact = (id: string, subject: string, statement: string, quote: string, more: Partial<Fact> = {}): Fact => ({
  id, projectId: "p", topic: "其他", subject, statement, status: "有效", rule: false, who: "周工", time: chat.time, quotes: [{ materialId: "m", text: quote }], audience: [], replacedBy: null, reason: null, confirmedByUser: false, ...more,
});
export const facts = [
  fact("1", "检查几段", "先只检查东段", "先检查东段，西段以后再说"),
  fact("2", "东段的价", "东段报 2.1 万元", "东段的价是两万一", { topic: "价格" }),
  fact("3", "东段的价", "上回报的 3.5 万元", "上回说的三万五不算了", { topic: "价格", status: "已过时", replacedBy: "2", reason: "按两段算的，现在只做一段" }),
];
/** 记录、材料换成别的 */
export const lookupOf = (own: Fact[] = facts, materials: Material[] = [chat]) => openLookup({ facts: own, materials, product: PRODUCT }, [OWNER]);

export const caller: Caller = { visitorId: "v", pretendPrimaryDown: false };
export const look = (tool: string, query: string) => ({ tool, args: { query } });
/** 给它看的内容里，写着这几个字的那一条是几号 */
export const labelOf = (q: FakeRequest, words: string) => new RegExp(`^([RYCD]\\d+)\\..*${words}`, "m").exec([...q.found, q.user].join("\n"))![1]!;

export type Say = { text: string; facts?: string[]; quotes?: string[]; suggest?: string | null };
/** 先查一遍，再照着 say 说；带着问题重问时没有工具，也走 say */
export const says = (query: string, say: (q: FakeRequest, round: number) => Say) => {
  let round = 0;
  return (q: FakeRequest): Reply => (q.tools.length && !q.found.length ? look("find_facts", query) : { facts: [], quotes: [], suggest: null, ...say(q, ++round) });
};
/** 不查，直接这么答。每次重写都还这么答 */
export const just = (text: string, more: Omit<Say, "text"> = {}): Reply => ({ text, facts: ["R1"], quotes: [], suggest: null, ...more });

export async function ask(question: string, 回答: NonNullable<FakeOptions["replies"]>["回答"], more: Partial<AnswerInput> = {}, fake: FakeOptions = {}) {
  const gate = fakeGate({ ...fake, replies: { 回答 } });
  const r = await answer({ question, now: "2026-01-05T10:00:00+08:00", lookup: lookupOf(), recent: [], summary: null, ...more }, gate, caller);
  return { r, gate };
}
