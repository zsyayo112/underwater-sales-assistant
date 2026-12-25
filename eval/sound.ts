// 一次整理的结果，不管材料是什么、模型怎么回答，都要守的规矩。
// 规矩来自 src/shared/types.ts、contracts.ts 的注释和 docs/tasks/flow.md。
// 流程的黑盒测试用它；跑真实模型时也用它，分数再高，规矩没守住也不行。
import { z } from "zod";
import type { PipelineInput, PipelineResult } from "../src/shared/contracts";
import { Change, Draft, Fact, Person, PRODUCT_ID, Todo } from "../src/shared/types";

/** 只有日期，或者带 +08:00 的北京时间 */
const BEIJING = /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?\+08:00)?$/;
const repeated = (list: string[]) => [...new Set(list.filter((x, i) => list.indexOf(x) !== i))];

/** 返回没守住的，一条一句话；空的就是都守住了 */
export function broken(r: PipelineResult, input: PipelineInput): string[] {
  const found: string[] = [];
  const must = (ok: unknown, rule: string, about = "") => { if (!ok) found.push(about ? `${rule}：${about.slice(0, 80)}` : rule); };

  // ---------- 格式和编号 ----------
  const lists = [["记录", Fact, r.facts], ["待办", Todo, r.todos], ["稿子", Draft, r.drafts], ["人物", Person, r.people], ["变化", Change, r.changes]] as const;
  for (const [name, schema, list] of lists) {
    const checked = z.array(schema).safeParse(list);
    must(checked.success, `${name}格式不对`, checked.error?.message);
    must(!repeated(list.map(x => x.id)).length, `${name}编号重复`, repeated(list.map(x => x.id)).join("、"));
  }
  for (const x of [...r.facts, ...r.todos, ...r.drafts, ...r.changes]) must(x.projectId === input.projectId, "混进了别的项目", x.id);
  must(r.headline.trim(), "最上面那句话是空的");

  // ---------- 记录 ----------
  const texts = new Map([...input.materials.map(m => [m.id, m.text] as const), [PRODUCT_ID, input.product]]);
  const facts = new Map(r.facts.map(f => [f.id, f]));
  // 林可确认过的一直算数，哪怕那份材料后来去掉了，所以她确认过的原话也认
  const confirmed = new Set(input.previous.facts.filter(f => f.confirmedByUser).flatMap(f => f.quotes.map(q => `${q.materialId} ${q.text}`)));
  const verbatim = (q: { materialId: string; text: string }) => q.text.trim() && (texts.get(q.materialId)?.includes(q.text) || confirmed.has(`${q.materialId} ${q.text}`));
  for (const f of r.facts) {
    for (const q of f.quotes) must(verbatim(q), "原话在材料里找不到", q.text);
    if (f.confirmedByUser) continue; // 林可自己定的，她说了算，不用再给理由
    must(f.status !== "有效" || f.who, "听不出是谁说的，不能算有效", f.statement);
    must(f.status === "有效" || f.reason?.trim(), `${f.status}没写原因`, f.statement);
    must(f.status !== "已过时" || f.replacedBy, "过时了没写被哪条取代", f.statement);
    must(!f.replacedBy || (f.replacedBy !== f.id && facts.has(f.replacedBy)), "取代它的那条不存在", f.statement);
  }
  for (const subject of repeated(r.facts.filter(f => f.status === "有效").map(f => f.subject))) must(false, "同一件事有两条有效", subject);

  // ---------- 待办 ----------
  const keys = r.todos.map(t => t.key);
  const drafts = new Set(r.drafts.map(d => d.id));
  // 办完的、去掉的只是留个底，当时的依据后来没了也不要紧
  const past = new Set(r.todos.filter(t => t.removed || t.state === "已解决").flatMap(t => [t.id, t.draftId]));
  /** 还在用、又没有提醒林可再看一眼的稿子，才要求依据都站得住 */
  const inUse = (d: Draft) => d.status === "可以用" && !past.has(d.id);
  must(!repeated(keys).length, "两条待办的 key 一样，再整理时认不出谁是谁", repeated(keys).join("、"));
  for (const t of r.todos) {
    must(t.key.split("|").length === 3 && t.key.split("|").every(part => part.trim()), "key 不是 事项|动作|对象", t.key);
    must(t.missing === null, "missing 应该由接口现算", t.title);
    must(t.state !== "在等" || t.waitingFor?.trim(), "在等，却没写等谁", t.title);
    must(t.due === null || BEIJING.test(t.due), "期限不是北京时间", `${t.title} ${t.due}`);
    must(past.has(t.id) || t.factIds.every(id => facts.has(id)), "待办的依据不存在", t.title);
    must(!t.draftId || drafts.has(t.draftId), "待办指向的稿子不存在", t.title);
    must((t.after ?? []).every(key => keys.includes(key) && key !== t.key), "要等的那条待办不存在", `${t.title} ${t.after}`);
  }

  // ---------- 写好的内容 ----------
  for (const d of r.drafts) {
    const used = d.factIds.map(id => facts.get(id));
    must(!inUse(d) || used.every(Boolean), "稿子用了不存在的记录", d.title);
    must(!inUse(d) || used.every(f => !f || (f.status === "有效" && f.audience.includes(d.to))), `稿子用了${d.to}不能看的记录`, d.body);
    must((d.status === "要林可看") === d.problems.length > 0, "状态和问题对不上", `${d.status} ${d.problems}`);
    must(!d.sheet || d.sheet.rows.every(row => row.length === d.sheet!.columns.length), "表格的行和列对不上", d.title);
    must(d.leftOut.every(x => x.what.trim() && x.why.trim()), "没写进去的内容没说明原因", d.title);
  }

  // ---------- 人物、分项目、没读成的 ----------
  const projects = new Set(input.projects.map(p => p.id));
  for (const p of r.people) {
    for (const q of p.quotes) must(verbatim(q), "人名的出处在材料里找不到", `${p.name} ${q.text}`);
    must(p.projectIds.every(id => projects.has(id)), "人物的项目不存在", p.name);
  }
  must(r.assigned.every(a => texts.has(a.materialId) && projects.has(a.projectId)), "分到了不存在的项目或材料", JSON.stringify(r.assigned));
  must(!repeated(r.assigned.map(a => a.materialId)).length, "一份材料分了两次");
  must(r.failed.every(f => texts.has(f.materialId) && f.reason.trim()), "没读成的材料没说明原因", JSON.stringify(r.failed));
  for (const c of r.changes) must(c.runId === input.runId && c.why.trim() && BEIJING.test(c.at), "变化没写清是哪次、为什么", c.subject);
  return found;
}
