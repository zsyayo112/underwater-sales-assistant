// 比变化：手写两次的记录，看它说哪几件事变了。
import { expect, test } from "vitest";
import type { Fact } from "../shared/types";
import { compare } from "./nodes/changes";
import type { Run } from "./run";

const fact = (id: string, statement: string, more: Partial<Fact> = {}): Fact => ({
  id, projectId: "p", topic: "范围", subject: "修几段路", statement, status: "有效", rule: false, who: "老周", time: null,
  quotes: [{ materialId: "m1", text: statement }], audience: [], replacedBy: null, reason: null, confirmedByUser: false, ...more,
});
const unsure = (id: string, statement: string, more: Partial<Fact> = {}) => fact(id, statement, { status: "待确认", reason: "听不出是谁说的", ...more });

const changes = (before: Fact[], now: Fact[]) => {
  const input = { projectId: "p", runId: "r1", now: "2026-01-05T10:00:00+08:00", previous: { facts: before, todos: [], drafts: [] } };
  return compare({ input } as unknown as Run, now, [], []).map(c => [c.kind, c.subject, c.before, c.after, c.why, c.factIds.join()]);
};

const EAST = fact("a", "只修东段");
const WEST = unsure("b", "西段也想一起修", { quotes: [{ materialId: "m2", text: "西段一起弄了吧" }] });

test("新冒出来的“待确认”：说一声还没定，原因照抄那条记录的；下次还在等，就不再说", () => {
  expect(changes([EAST], [EAST, WEST])).toEqual([["新增", "修几段路", null, "还没定，要你确认", "听不出是谁说的", "b"]]);
  expect(changes([EAST, WEST], [EAST, WEST])).toEqual([]);
  // 换了说法、编号也变了，但还是那句原话
  expect(changes([EAST, WEST], [EAST, { ...WEST, id: "c", statement: "想把西边那段加进来" }])).toEqual([]);
});

test("两边打架，原来那条已经说了“还没定”，另一边不再说；别的事照说", () => {
  const clash = { ...EAST, status: "待确认" as const, reason: "新材料说两段都修" };
  const other = unsure("d", "可能要延期", { subject: "工期", quotes: [{ materialId: "m2", text: "怕是要拖" }] });
  expect(changes([EAST], [clash, WEST, other])).toEqual([
    ["变了", "修几段路", "只修东段", "还没定，要你确认", "新材料说两段都修", "a"],
    ["新增", "工期", null, "还没定，要你确认", "听不出是谁说的", "d"],
  ]);
});

test("原来那条并进了别的记录，现在一起待确认：说“还没定”，不能说成“没有这句话了”", () => {
  const merged = unsure("e", "东段先修，西段再议", { quotes: [{ materialId: "m2", text: "西段再说" }, ...EAST.quotes] });
  expect(changes([EAST], [merged])).toEqual([["变了", "修几段路", "只修东段", "还没定，要你确认", "听不出是谁说的", "e"]]);
});
