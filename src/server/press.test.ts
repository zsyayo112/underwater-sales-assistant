// 压摘要：一个项目同时只压一遍；压不成过几句再试；恢复示例以后，清空以前的摘要不能又存回来。
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { POST as editTurn } from "@/app/api/chat/[id]/route";
import { POST as reset } from "@/app/api/reset/route";
import { GET as getState } from "@/app/api/state/route";
import { answer, summarize } from "../agent/answer";
import { type Caller, ModelsDownError } from "../shared/contracts";
import { pair } from "../store/testing";
import { press } from "./press";
import { browser, emptyBackend, post, say, settle } from "./testing";

vi.mock("../agent/answer", async original => ({ ...(await original<object>()), answer: vi.fn(), summarize: vi.fn() }));

let backend: ReturnType<typeof emptyBackend>;
/** 正在压的，等测试来写 */
let pressing: { caller: Caller; write(text: string): void; fail(): void }[];
const changed = vi.fn();

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("ASKS_PER_HOUR", "1000");
  backend = emptyBackend(changed);
  pressing = [];
  vi.mocked(answer).mockResolvedValue({ text: "好", quotes: [], suggestMaterial: null });
  vi.mocked(summarize).mockImplementation((_older, _before, _gate, caller) => new Promise((write, reject) => {
    pressing.push({ caller, write, fail: () => reject(new ModelsDownError("忙")) });
  }));
});
afterEach(async () => {
  await settle();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  backend.close();
});

/** 已经聊了 rounds 问的人 */
async function talked(rounds: number) {
  const lin = browser();
  const { visitor } = await lin(getState);
  for (let i = 0; i < rounds; i++) backend.store.addChatPair(visitor, ...pair(`第 ${i + 1} 问`, "好"));
  return { lin, visitor, say: async () => { await say(lin, "接着问"); await settle(); } };
}

test("上一遍还没压完，又答完几句：不再压一遍；压好了通知备份", async () => {
  const { visitor, say } = await talked(15);
  for (let i = 0; i < 4; i++) await say();
  expect(pressing).toHaveLength(1);
  expect(pressing[0]!.caller).toMatchObject({ visitorId: visitor, cutOnStop: true });
  changed.mockClear();
  pressing[0]!.write("聊过靠岸的事");
  await settle();
  expect(backend.store.chat(visitor, "bridge").summary).toBe("聊过靠岸的事");
  expect(changed).toHaveBeenCalled();
});

test("压不成：过四问再试，不是每问一句都重来；压成以后照常", async () => {
  const { visitor, say } = await talked(15);
  const tries: number[] = [];
  for (let i = 0; i < 9; i++) {
    await say();
    tries.push(pressing.length);
    pressing.at(-1)!.fail();
    await settle();
  }
  expect(tries).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 3]);
  for (let i = 0; i < 4; i++) await say();
  pressing.at(-1)!.write("终于压成了");
  await settle();
  expect(backend.store.chat(visitor, "bridge").summary).toBe("终于压成了");
  await say(); // 刚压过，只剩二十来句，不用压
  expect(pressing).toHaveLength(4);
});

test("压到一半恢复示例：断开，摘要不会又存回来；清空后重新聊，照常会压", async () => {
  const { lin, visitor, say } = await talked(15);
  await say();
  await lin(reset, post({}));
  expect(pressing[0]!.caller.signal!.aborted).toBe(true);
  for (let i = 0; i < 16; i++) backend.store.addChatPair(visitor, ...pair("新聊的", "好"));
  void press(visitor, "bridge");
  pressing[0]!.write("清空以前聊的");
  await settle();
  expect(backend.store.chat(visitor, "bridge").summary).toBeNull();
  await say();
  expect(pressing).toHaveLength(2); // 旧的那遍收尾时，没有把新的这遍忘掉
  pressing[1]!.write("清空以后聊的");
  await settle();
  expect(backend.store.chat(visitor, "bridge").summary).toBe("清空以后聊的");
});

test("不用记：那句的提议没了，刷新也不再冒出来；别人的改不了，别的改法不收", async () => {
  const lin = browser();
  const { visitor } = await lin(getState);
  const [, reply] = backend.store.addChatPair(visitor, ...pair("船改到四点了", "好", { suggestMaterial: "船改到四点" }));
  const dismiss = post({ suggestMaterial: null }, { id: reply.id });
  expect((await browser()(editTurn, dismiss)).status).toBe(404);
  expect((await lin(editTurn, post({ suggestMaterial: "改成别的" }, { id: reply.id }))).status).toBe(400);
  const { queue } = backend;
  queue.enqueue(visitor, "bridge");
  expect((await lin(editTurn, dismiss)).data).toEqual({ ...reply, suggestMaterial: null });
  expect(queue.enqueue(visitor, "bridge")).toMatchObject({ reused: true }); // 不算她改过东西，再点整理还是那一次
  expect((await lin(getState)).data.chat[1]).toEqual({ ...reply, suggestMaterial: null });
});
