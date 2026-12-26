// 提问没答成、超时、次数和费用到上限、答到一半恢复示例。
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { GET as seeAsk } from "@/app/api/ask/[id]/route";
import { POST as reset } from "@/app/api/reset/route";
import { GET as getState } from "@/app/api/state/route";
import { answer } from "../agent/answer";
import { openGate } from "../agent/model";
import { ModelsDownError } from "../shared/contracts";
import { useAssistant } from "./assistant";
import { at, browser, emptyBackend, page, post, say, settle, stop, talk, type Waiting, waitingAnswers } from "./testing";

vi.mock("../agent/answer", async original => ({ ...(await original<object>()), answer: vi.fn() }));

let backend: ReturnType<typeof emptyBackend>;
let waiting: Waiting[];
const changed = vi.fn();
const left = (visitor: string) => backend.store.takeQuota(visitor, "提问", 0).left;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {}); // 没答成的会记进服务器日志
  backend = emptyBackend(changed);
  vi.mocked(answer).mockImplementation(waitingAnswers((waiting = [])));
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await settle();
  backend.close();
  vi.restoreAllMocks();
});

describe("没答成", () => {
  const down = "没答成，模型现在太忙。";
  const wrong = "没答成，出了点问题。";
  test.each([
    ["模型忙、连不上", new ModelsDownError("模型服务太忙或者连不上，过一会儿再点一次"), down],
    ["模型没按要求回答", new ModelsDownError("模型没按要求回答，再点一次"), wrong],
    ["程序自己出错", new Error("SQLITE_BUSY at C:/secret"), wrong],
    ["框架包了一层的", new Error("outer", { cause: new ModelsDownError("忙") }), down],
  ])("%s：说人话，留着等她处理，什么都不存，不算次数", async (_, error, message) => {
    const lin = browser();
    const id = randomUUID();
    const { visitor } = await lin(getState);
    const before = left(visitor);
    await say(lin, "船几点靠岸？", { id });
    waiting[0]!.fail(error);
    await settle();
    expect(await page(lin)).toMatchObject({ asking: { id, state: "没答成", error: message, canRetry: true }, chat: [] });
    expect(left(visitor)).toBe(before);
    expect((await stop(lin, id)).data).toEqual({}); // 收起来
    expect((await page(lin)).asking).toBeNull();
  });

  test("没收起就问别的：旧的那句让开", async () => {
    const lin = browser();
    await say(lin, "第一句");
    waiting[0]!.fail(new Error("坏了"));
    await settle();
    await say(lin, "第二句");
    expect((await page(lin)).asking!.question).toBe("第二句");
    waiting[1]!.reply("好");
    await settle();
    expect(await page(lin)).toMatchObject({ asking: null, chat: [{ text: "第二句" }, { text: "好" }] });
  });

  test("90 秒还没好就断开，不算次数；晚到的回答不要", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const lin = browser();
    const id = randomUUID();
    const { visitor } = await lin(getState);
    const before = left(visitor);
    await say(lin, "船几点靠岸？", { id });
    vi.advanceTimersByTime(89_000);
    expect((await lin(seeAsk, { id })).data.state).toBe("在答");
    vi.advanceTimersByTime(1_000);
    expect(waiting[0]!.caller.signal!.aborted).toBe(true);
    expect((await lin(seeAsk, { id })).data).toMatchObject({ state: "没答成", error: "太久了，没答成。", canRetry: true });
    waiting[0]!.reply("晚到的回答");
    await settle();
    expect(await talk(lin)).toEqual([]);
    expect(left(visitor)).toBe(before);
  });
});

describe("次数和费用", () => {
  test("正在答的也占名额：剩两次，就只能同时问两句；没答成的让出来，自己停的不让", async () => {
    vi.stubEnv("ASKS_PER_HOUR", "2");
    const lin = browser();
    await lin(getState);
    const id = randomUUID();
    await say(lin, "一", { id });
    await say(lin, "二", { project: "reservoir" });
    expect(await say(lin, "三", { project: "university" })).toMatchObject({ status: 429, data: { code: "too_many" } });
    waiting[0]!.fail(new Error("模型坏了"));
    await settle();
    expect((await say(lin, "三", { project: "university" })).status).toBe(200);
    // 自己点停的算一次，不让出来：问了就停、停了再问，也只有这么多次
    await stop(lin, (await page(lin, "university")).asking!.id);
    expect(await say(lin, "四", { project: "university" })).toMatchObject({ status: 429, data: { code: "too_many" } });
    waiting[1]!.reply("好");
    await settle();
    expect(await say(lin, "五")).toMatchObject({ status: 429, data: { message: expect.stringContaining("这个小时已经提问了 2 次") } });
    expect(waiting).toHaveLength(3);
  });

  test("当天的费用到上限：再问当场退回；答到一半到的，下一个请求发出去之前闸口就拦下，再问一次也没用", async () => {
    const real = await vi.importActual<typeof import("../agent/answer")>("../agent/answer");
    vi.mocked(answer).mockImplementation(real.answer);
    vi.stubEnv("YUAN_PER_DAY", "0.000001"); // 发一次就到了
    const send = vi.fn(async () => Response.json({
      choices: [{ index: 0, finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "find_facts", arguments: '{"query":"船"}' } }] } }],
      usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 },
    }));
    useAssistant({ store: backend.store, queue: backend.queue, product: "", gate: openGate({ apiKey: "fake", send, spend: backend.store.spend, waitMs: 1 }) });
    const lin = browser();
    const { status, data: { id } } = await say(lin, "船几点靠岸？");
    expect(status).toBe(200);
    const full = "今天的模型费用到上限了，明天可以再来。现在可以先看已有的结果。";
    await vi.waitFor(async () => expect((await lin(seeAsk, { id })).data).toMatchObject({ state: "没答成", error: full, canRetry: false }), 10_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await say(lin, "再问一次")).toMatchObject({ status: 429, data: { code: "too_many", message: full } });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

test("答到一半恢复示例：请求断开，清空以后还是空的；只管开着的那一场", async () => {
  const lin = browser();
  await say(lin, "清空前问的");
  await say(lin, "水库水位多少", { project: "reservoir" });
  await lin(reset, post({}, at("bridge")));
  expect(waiting.map(one => one.caller.signal!.aborted)).toEqual([true, false]);
  waiting.forEach(one => one.reply("答好了"));
  await settle();
  expect(await page(lin)).toMatchObject({ asking: null, chat: [] });
  expect(await talk(lin, "reservoir")).toEqual(["水库水位多少", "答好了"]);
});
