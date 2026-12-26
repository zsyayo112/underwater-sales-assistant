// 测试用的工作台：场景 B 的材料、假闸口、记在内存里的结果。不是程序的一部分。
import { readFileSync } from "node:fs";
import type { PipelineHooks, PipelineInput, PipelineResult } from "../../shared/contracts";
import type { Material, Project, RunLog } from "../../shared/types";
import { fakeGate, type FakeOptions, type FakeRequest, type Step } from "../fake";
import { runPipeline } from "../graph";
import { loadScene, memoryHooks } from "../try";
import { replies } from "./scene-b";

export const BRIDGE = "bridge";
type Replies = NonNullable<FakeOptions["replies"]>;

/** 测试另写的回答优先；它返回 undefined 时，用场景 B 写好的；还没有，才用假闸口默认的 */
function withDefaults(mine: Replies = {}): Replies {
  const either = (step: Step) => (q: FakeRequest) => {
    for (const from of [mine[step], replies[step]]) {
      const reply = typeof from === "function" ? from(q) : from;
      if (reply !== undefined) return reply;
    }
    return undefined;
  };
  const names = [...Object.keys(replies), ...Object.keys(mine)] as Step[];
  return Object.fromEntries(names.map(step => [step, either(step)]));
}

const SCENE = loadScene("scene-b");
type Saved = Map<string, Promise<unknown>>;

export function bench(fake: FakeOptions = {}, more: Partial<PipelineInput> = {}, saved: Saved = new Map()) {
  const log: RunLog[] = [];
  const hooks = memoryHooks(log, saved);
  const gate = fakeGate({ ...fake, replies: withDefaults(fake.replies) });
  const input: PipelineInput = { ...SCENE, ...more };
  /** 每次跑之前把请求数清零，存过的小块留着 */
  const run = (change: Partial<PipelineInput> = {}, other: Partial<PipelineHooks> = {}) => {
    gate.reset();
    log.length = 0;
    return runPipeline({ ...input, ...change }, { ...hooks, ...other }, gate);
  };
  return { input, gate, log, run };
}

async function runFirst() {
  const saved: Saved = new Map();
  const { gate, run } = bench({}, {}, saved);
  const first = await run();
  return { saved, first, requests: gate.requests };
}
let ran: ReturnType<typeof runFirst> | undefined;

/** 已经跑过一遍的工作台，first 是那一遍的结果。那一遍只真跑一次，每个测试拿到的存货是自己的一份，互不影响 */
export async function ready(fake: FakeOptions = {}, more: Partial<PipelineInput> = {}) {
  const { saved, first, requests } = await (ran ??= runFirst());
  return { ...bench(fake, more, new Map(saved)), first, requests };
}

/** 接着上次的结果再整理 */
export const after = ({ facts, todos, drafts, people }: PipelineResult) => ({ previous: { facts, todos, drafts }, people });

const read = (file: string) => JSON.parse(readFileSync(`data/simulated/${file}`, "utf8")) as unknown;
type Simulated = { id: string; material: Omit<Material, "id" | "projectId" | "removed" | "version" | "addedAt">; expect: { mustNotAppear?: string[] } };
const items = [...(read("updates.json") as Simulated[]), ...(read("noise.json") as Simulated[])];

const asMaterial = (m: Partial<Material> & { id: string }, projectId: string | null) => ({ removed: false, version: 1, addedAt: "2026-12-18T15:00:00+08:00", origin: "simulated", ...m, projectId }) as Material;

/** 模拟材料：u1 到 u6 是新消息，n01 到 n30 是干扰 */
export const extra = (id: string, projectId: string | null = BRIDGE): Material => asMaterial({ id, ...items.find(x => x.id === id)!.material }, projectId);
export const mustNotAppear = (id: string): string[] => items.find(x => x.id === id)!.expect.mustNotAppear ?? [];

export function secondProject(): { project: Project; materials: Material[] } {
  const { project, materials } = read("second-project.json") as { project: Project; materials: (Partial<Material> & { id: string })[] };
  return { project, materials: materials.map(m => asMaterial(m, project.id)) };
}

/** 一段普通的便签 */
export const note = (id: string, text: string, more: Partial<Material> = {}): Material => asMaterial({ id, kind: "note", title: `便签 ${id}`, time: "2026-12-18T15:00:00+08:00", by: "林可", text, ...more }, BRIDGE);

export const steps = (requests: FakeRequest[]) => Object.fromEntries([...Map.groupBy(requests, q => q.step)].map(([step, list]) => [step, list.length]));

/** 发给收件人看的每一个字 */
export const shown = (r: PipelineResult, to?: string) =>
  r.drafts.filter(d => !to || d.to === to || d.via === to).flatMap(d => [d.title, d.body, d.sheet?.heading, d.sheet?.notice, ...(d.sheet?.columns ?? []), ...(d.sheet?.rows.flat() ?? [])]).filter(Boolean).join("\n");
