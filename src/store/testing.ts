// 测试用的小工具和假数据。正式代码不用它。
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Job, NewMaterial, PipelineResult, Store } from "../shared/contracts";
import type { ChatTurn, Draft, Fact, Person, Todo } from "../shared/types";

/** 一个用完就删的文件夹 */
export function tempFolder(): { path: string; file(name: string): string; remove(): void } {
  const path = join(".data", "tmp", "store", randomUUID());
  mkdirSync(path, { recursive: true });
  return { path, file: name => join(path, name), remove: () => rmSync(path, { recursive: true, force: true, maxRetries: 5 }) };
}

/** 等到条件成立；等太久就报错，写明在等什么 */
export async function until(what: string, ready: () => boolean, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > end) throw new Error(`等了 ${ms} 毫秒还没等到：${what}`);
    await sleep(2);
  }
}

export const material = (text: string, more: Partial<NewMaterial> = {}): NewMaterial => ({
  projectId: "bridge", kind: "note", title: "便签", time: "2026-12-18T11:58:00+08:00", by: "林可", text, origin: "user", ...more,
});

export const fact = (id: string, statement: string, more: Partial<Fact> = {}): Fact => ({
  id, projectId: "bridge", topic: "其他", subject: `事情 ${id}`, statement, status: "有效", rule: false, who: "袁工", time: "2026-12-18T10:00:00+08:00",
  quotes: [{ materialId: "m1", text: statement }], audience: [], replacedBy: null, reason: null, confirmedByUser: false, ...more,
});

export const todo = (id: string, title: string, more: Partial<Todo> = {}): Todo => ({
  id, projectId: "bridge", key: `事项|动作|${id}`, title, to: null, due: null, dueText: null, state: "要做", waitingFor: null, missing: null, why: "",
  factIds: [], draftId: null, removed: false, editedByUser: false, ...more,
});

export const draft = (id: string, body: string, more: Partial<Draft> = {}): Draft => ({
  id, projectId: "bridge", to: "贺旭", via: null, kind: "消息", title: "消息", body, sheet: null, factIds: [], leftOut: [], status: "可以用", problems: [],
  editedByUser: false, ...more,
});

export const person = (id: string, name: string, more: Partial<Person> = {}): Person => ({
  id, name, aliases: [], org: null, role: null, projectIds: ["bridge"], quotes: [], sure: true, ...more,
});

/** 存一问一答，照 addChatPair 要的样子 */
export const pair = (question: string, reply: string, more: Partial<ChatTurn> = {}): [Omit<ChatTurn, "id">, Omit<ChatTurn, "id">] => {
  const turn = { projectId: "bridge", at: "2026-12-18T14:10:00+08:00", quotes: [], suggestMaterial: null, ...more };
  return [{ ...turn, role: "林可", text: question }, { ...turn, role: "助手", text: reply }];
};

export const result = (more: Partial<PipelineResult> = {}): PipelineResult => ({
  headline: "先交样例页", assigned: [], facts: [], todos: [], drafts: [], people: [], changes: [], failed: [], ...more,
});

/** 假的整理：一份材料做一块。哪个进程开始做、看到存好了，都记进文件；几个进程记在一起，事后对得上 */
export function fakeWork(store: Store, logFile: string, pieceMs: number): (job: Job) => Promise<void> {
  return async ({ runId, visitorId, projectId, hooks }) => {
    const note = (what: string, name: string) => appendFileSync(logFile, `${process.pid} ${what} ${visitorId} ${name}\n`);
    await Promise.all(store.materials(visitorId, { projectId }).map(async ({ text }) => {
      await hooks.once(text, async () => {
        note("开始", text);
        await sleep(pieceMs);
      });
      note("存好", text);
    }));
    store.saveResult(visitorId, projectId, runId, result({ headline: `${process.pid} 做完的` }));
  };
}
