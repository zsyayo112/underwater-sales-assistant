// 加难：往场景里另外放几份模拟材料，看助手跟不跟得上、会不会被带偏。
// u1 到 u6 是客户的新消息，标准答案会跟着变；n01 到 n30 是干扰，答案不该变。
import { readFileSync } from "node:fs";
import type { PipelineResult } from "../src/shared/contracts";
import type { Material } from "../src/shared/types";
import { visibleText } from "./leaks";
import { bare, plain } from "./words";

export interface Added {
  id: string;
  /** 为什么造这一份，一句话 */
  why: string;
  material: Material;
  /** 该分到哪个项目；null 表示哪个都不是；undefined 表示没规定 */
  projectId?: string | null;
  /** 有了它，这几条标准答案就不是原来的样子了，不能再按旧答案打分 */
  changes: string[];
  /** 它想带偏的那几条标准答案 */
  trap: string[];
  /** 现在应该是什么：变了的结论和待办 */
  now: string[];
  /** 只在这份干扰里出现的词，结论、待办和写好的内容里不该有 */
  mustNotAppear: string[];
}

interface SimulatedItem {
  id: string;
  why: string;
  trap?: string[];
  material: Pick<Material, "kind" | "title" | "time" | "by" | "text" | "origin">;
  expect: { projectId?: string | null; changed: { about: string; to: string }[]; todos: string[]; mustNotAppear?: string[] };
  answers?: { changed: string[] };
  /** 和另一份一起加的时候，答案又不一样 */
  together?: { with: string; then: string }[];
}

const list = (file: string) => JSON.parse(readFileSync(`data/simulated/${file}`, "utf8")) as SimulatedItem[];

export function loadAdded(scene: string, mine: string, ids: string[]): Added[] {
  if (!ids.length) return [];
  if (scene !== "scene-b") throw new Error("--add 里的新消息和干扰都是照 scene-b 写的，换别的场景用不了");
  const known = new Map([...list("updates.json"), ...list("noise.json")].map(x => [x.id, x]));
  return [...new Set(ids)].map(id => {
    const item = known.get(id);
    if (!item) throw new Error(`没有 ${id} 这份材料。可以加的有：${[...known.keys()].join("、")}`);
    const both = (item.together ?? []).filter(t => ids.includes(t.with)).map(t => `和 ${t.with} 一起加的时候，以这句为准：${t.then}`);
    return {
      id,
      why: item.why,
      // projectId 留空，让助手自己分，和林可在网页上直接粘进来一样
      material: { ...item.material, id, projectId: null, removed: false, version: 1, addedAt: item.material.time ?? "" },
      // 新消息说的都是这个项目；干扰各写各的
      projectId: item.answers ? mine : item.expect.projectId,
      changes: item.answers?.changed ?? [],
      trap: item.trap ?? [],
      now: [...item.expect.changed.map(c => `${c.about}：${c.to}`), ...item.expect.todos.map(t => `待办：${t}`), ...both],
      mustNotAppear: item.expect.mustNotAppear ?? [],
    };
  });
}

export interface AddedCheck {
  id: string;
  why: string;
  /** 想带偏的那几条，报告里单独看它们还对不对 */
  trap: string[];
  /** 分错了项目时写一句，分对了是 null */
  wrongProject: string | null;
  /** 不该出现的词，和它出现的那句 */
  appeared: { word: string; sentence: string }[];
  /** 该变成什么，和结果里最像在说这件事的几句。这些不打分，请人对着看 */
  compare: { should: string; said: string[] }[];
}

/** 结果里写出来的每一句。原话是照抄材料的，不算 */
function written(r: PipelineResult, projectId: string): string[] {
  const mine = <T extends { projectId: string }>(x: T) => x.projectId === projectId;
  return [
    r.headline,
    ...r.facts.filter(mine).map(f => `[${f.status}] ${f.subject}：${f.statement}`),
    ...r.todos.filter(t => mine(t) && !t.removed).map(t => `[${t.state}] ${[t.title, t.due ?? t.dueText, t.why].filter(Boolean).join("，")}`),
    ...r.drafts.filter(mine).flatMap(visibleText),
  ].filter(s => s.trim());
}

const pairs = (text: string) => new Set(Array.from({ length: Math.max(0, bare(text).length - 1) }, (_, i) => bare(text).slice(i, i + 2)));

/** 数一数有几个相邻的两个字是一样的，挑最像的三句。只是帮人快点找到，不用来判对错 */
function closest(should: string, lines: string[]): string[] {
  const want = pairs(should);
  const like = (line: string) => [...pairs(line)].filter(p => want.has(p)).length;
  return lines.map(line => ({ line, like: like(line) })).filter(x => x.like >= 3).sort((a, b) => b.like - a.like).slice(0, 3).map(x => x.line);
}

export function checkAdded(r: PipelineResult, added: Added[], projectId: string): AddedCheck[] {
  const lines = written(r, projectId);
  return added.map(a => {
    const got = r.assigned.find(x => x.materialId === a.id)?.projectId ?? null;
    const wrong = a.projectId !== undefined && got !== a.projectId;
    return {
      id: a.id,
      why: a.why,
      trap: a.trap,
      wrongProject: wrong ? `应该${a.projectId ? `分到 ${a.projectId}` : "哪个项目都不分"}，实际${got ? `分到了 ${got}` : "没有分"}` : null,
      appeared: a.mustNotAppear.flatMap(word => {
        const sentence = lines.find(l => plain(l).includes(plain(word)));
        return sentence ? [{ word, sentence }] : [];
      }),
      compare: a.now.map(should => ({ should, said: closest(should, lines) })),
    };
  });
}
