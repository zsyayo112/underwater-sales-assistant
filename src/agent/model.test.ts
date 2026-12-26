// 模型闸口：不超过上限、会重试、会换备用、停得住、日志里没有 Key。
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { type Caller, type JsonRequest, type ModelGate, ModelsDownError, StoppedError } from "../shared/contracts";
import type { RunLog } from "../shared/types";
import { type Fault, fakeGate } from "./fake";
import { FLASH, openGate, PRIMARY, PRO, type Send } from "./model";

const Hello = z.object({ hello: z.string() });
const ask = (more: Partial<JsonRequest<{ hello: string }>> = {}): JsonRequest<{ hello: string }> => ({ use: "读", system: "# 任务：读材料", user: "你好", schema: Hello, ...more });

function caller(more: Partial<Caller> = {}): Caller & { entries: RunLog[] } {
  const entries: RunLog[] = [];
  return { visitorId: "v1", pretendPrimaryDown: false, log: e => void entries.push(e), entries, ...more };
}

const replies = { 读材料: { hello: "好" } };
const ok = (content: string) => Response.json({ choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }] });
const quick = { apiKey: "key-for-test", max: 9, waitMs: 1, timeoutMs: 500 };

afterEach(() => vi.unstubAllEnvs());

describe("同时几个", () => {
  test("全站和每个访客都不超过自己的上限，最后一个都不少", async () => {
    const running = new Map<string, number>();
    const most = new Map<string, number>();
    const count = (who: string, n: number) => {
      running.set(who, (running.get(who) ?? 0) + n);
      most.set(who, Math.max(most.get(who) ?? 0, running.get(who)!));
    };
    const send: Send = async (_url, _init, { visitorId }) => {
      ["全站", visitorId].forEach(who => count(who, 1));
      await sleep(3);
      ["全站", visitorId].forEach(who => count(who, -1));
      return ok('{"hello":"好"}');
    };
    const gate = openGate({ ...quick, max: 5, maxPerVisitor: 3, send });
    const answers = await Promise.all(Array.from({ length: 40 }, (_, i) => gate.json(ask(), caller({ visitorId: i % 4 ? "忙的" : "闲的" }))));
    expect(answers).toHaveLength(40);
    expect(most.get("全站")).toBe(5);
    expect(most.get("忙的")).toBeLessThanOrEqual(3);
  });

  test("材料多的访客堵不住别人：谁手上在做的少，先给谁", async () => {
    const order: string[] = [];
    const send: Send = async (_u, _i, { visitorId }) => {
      order.push(visitorId);
      await sleep(3);
      return ok('{"hello":"好"}');
    };
    const gate = openGate({ ...quick, max: 2, maxPerVisitor: 2, send });
    const busy = Array.from({ length: 10 }, () => gate.json(ask(), caller({ visitorId: "多" })));
    const late = gate.json(ask(), caller({ visitorId: "少" }));
    await Promise.all([...busy, late]);
    expect(order.indexOf("少")).toBe(2);
  });

  test("开了两个闸口，加起来也不超过环境变量里的上限", async () => {
    vi.stubEnv("MODEL_MAX", "2");
    vi.stubEnv("DEEPSEEK_API_KEY", "key-for-test");
    let running = 0;
    let most = 0;
    const send: Send = async () => {
      most = Math.max(most, ++running);
      await sleep(2);
      running--;
      return ok('{"hello":"好"}');
    };
    const gates = [openGate({ send }), openGate({ send })];
    await Promise.all(Array.from({ length: 12 }, (_, i) => gates[i % 2]!.json(ask(), caller())));
    expect(most).toBe(2);
  });
});

describe("出错了怎么办", () => {
  const faults: Fault[] = ["超时", "429", "500", "503", "断网", "空回答", "坏 JSON", "格式不对"];

  test.each(faults)("%s：再试一次", async fault => {
    // 等得久一点：电脑忙的时候，第二次明明能答，也会被算成超时，换到备用的去
    const gate = fakeGate({ replies, faults: [fault], timeoutMs: 400 });
    const who = caller();
    expect(await gate.json(ask(), who)).toEqual({ hello: "好" });
    expect(gate.requests.map(r => r.model)).toEqual([FLASH, FLASH]);
    expect(who.entries.map(e => [e.tries, e.usedFallback])).toEqual([[1, false], [2, false]]);
    expect(who.entries[0]!.text).toMatch(/没成/);
  });

  test("写得没完没了、写到头被截断：再问同一个模型还是那样，直接换备用的；每次最多写多长，跟着请求一起发出去", async () => {
    const sent: { model: string; max_tokens: number }[] = [];
    const endless = JSON.stringify({ choices: [{ finish_reason: "length", message: { role: "assistant", content: " ".repeat(500) } }] });
    const gate = openGate({ ...quick, send: async (_u, init) => { sent.push(JSON.parse(String(init.body))); return sent.length % 2 ? new Response(endless) : ok('{"hello":"好"}'); } });
    expect(await gate.json(ask({ longest: 900 }), caller())).toEqual({ hello: "好" });
    expect(sent.map(b => [b.model, b.max_tokens])).toEqual([[FLASH, 900], [PRO, 900]]);
    // 没说最多写多长的，也有个上限；一边查资料一边写的也一样
    await gate.json(ask(), caller());
    await gate.chat("起草", caller(), 700).primary.invoke([["user", "写"]]).catch(() => {});
    expect(sent.slice(2).map(b => b.max_tokens)).toEqual([8000, 8000, 700]);
  });

  test("主模型两次不行，换备用模型", async () => {
    const gate = fakeGate({ replies, down: "主模型" });
    const who = caller();
    expect(await gate.json(ask(), who)).toEqual({ hello: "好" });
    expect(gate.requests.map(r => r.model)).toEqual([FLASH, FLASH, PRO]);
    expect(who.entries.at(-1)).toMatchObject({ usedFallback: true, tries: 3, model: PRO });
  });

  test("备用也两次不行，抛 ModelsDownError", async () => {
    const gate = fakeGate({ replies, down: "两个都坏" });
    await expect(gate.json(ask({ use: "合并" }), caller())).rejects.toBeInstanceOf(ModelsDownError);
    expect(gate.requests.map(r => r.model)).toEqual([PRO, PRO, FLASH, FLASH]);
  });

  test("只有 flash 能看图，所以看图没有备用", async () => {
    const gate = fakeGate({ down: "主模型" });
    await expect(gate.json(ask({ use: "看图" }), caller())).rejects.toBeInstanceOf(ModelsDownError);
    expect(gate.requests.map(r => r.model)).toEqual([FLASH, FLASH]);
  });

  const TOLD = { 太忙: "模型服务太忙或者连不上，过一会儿再点一次", 没答好: "模型没按要求回答，再点一次", 不让用: "模型的 Key 不对或者余额不足，这个要找管理的人" };
  test.each<[Fault, keyof typeof TOLD, string]>([
    ["503", "太忙", "503 对方太忙"], ["429", "太忙", "429 请求太多，被限流"], ["500", "太忙", "500 对方出错"], ["断网", "太忙", "连不上"], ["超时", "太忙", "超时"],
    ["坏 JSON", "没答好", "回答的格式不对"], ["格式不对", "没答好", "回答的格式不对"], ["空回答", "没答好", "空回答"], ["截断", "没答好", "回答太长"], ["400", "没答好", "400 请求被拒绝"],
    ["401", "不让用", "401 Key 不对"], ["402", "不让用", "402 余额不足"],
  ])("一直%s：页面上只说三种话里的“%s”，原话写在日志里", async (fault, told, raw) => {
    const who = caller();
    await expect(fakeGate({ replies, faults: () => fault, timeoutMs: 20 }).json(ask(), who)).rejects.toMatchObject({ name: "ModelsDownError", message: TOLD[told] });
    expect(who.entries.every(e => e.text.includes(raw))).toBe(true);
  });

  test("Key 不对，同一个模型不用再试", async () => {
    const models: string[] = [];
    const gate = openGate({ ...quick, send: async (_u, _i, { model }) => { models.push(model); return new Response("no", { status: 401 }); } });
    await expect(gate.json(ask(), caller())).rejects.toThrow("Key 不对");
    expect(models).toEqual([FLASH, PRO]);
  });

  test("格式不对时，把上次的回答和错在哪告诉模型", async () => {
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    const answers = ['{"hello": 1}', '{"hello":"改好了"}'];
    const gate = openGate({ ...quick, send: async (_u, init) => { bodies.push(JSON.parse(String(init.body))); return ok(answers.shift()!); } });
    expect(await gate.json(ask(), caller())).toEqual({ hello: "改好了" });
    const [, , last, problem] = bodies[1]!.messages;
    expect(last).toMatchObject({ role: "assistant", content: '{"hello": 1}' });
    expect(problem!.content).toContain("hello");
  });

  test("超时按发出去以后算，排队的时间不算", async () => {
    const gate = openGate({ ...quick, max: 1, timeoutMs: 40, send: async () => { await sleep(15); return ok('{"hello":"好"}'); } });
    const who = caller();
    await Promise.all(Array.from({ length: 6 }, () => gate.json(ask(), who)));
    expect(who.entries.every(e => e.tries === 1)).toBe(true);
  });
});

test("刚领到号、还没发出去就点了停止：不再发", async () => {
  const stop = new AbortController();
  const remove = stop.signal.removeEventListener.bind(stop.signal);
  // 领到号的那一刻，闸口会撤掉"排队时停止"的监听；停止正好落在这一刻，最容易漏掉
  stop.signal.removeEventListener = (...args: Parameters<typeof remove>) => { remove(...args); stop.abort(); };
  const gate = fakeGate({ replies });
  await expect(gate.json(ask(), caller({ signal: stop.signal }))).rejects.toBeInstanceOf(StoppedError);
  expect(gate.count).toBe(0);
});

describe("假装主模型出错", () => {
  test("不真的去问主模型，直接用备用，日志里每条都写着换过", async () => {
    const gate = fakeGate({ replies });
    const who = caller({ pretendPrimaryDown: true });
    await gate.json(ask(), who);
    await gate.json(ask({ use: "合并" }), who);
    expect(gate.requests.map(r => r.model)).toEqual([PRO, FLASH]);
    expect(who.entries.every(e => e.usedFallback)).toBe(true);
  });
});

describe("停止", () => {
  test("在排队的马上停，已经发出去的等它答完", async () => {
    const gate = fakeGate({ replies, latency: 15, max: 1 });
    const stop = new AbortController();
    const who = caller({ signal: stop.signal });
    const [sent, waiting] = [gate.json(ask(), who), gate.json(ask(), who)];
    await sleep(5);
    stop.abort();
    await expect(waiting).rejects.toBeInstanceOf(StoppedError);
    await expect(sent).resolves.toEqual({ hello: "好" });
    await expect(gate.json(ask(), who)).rejects.toBeInstanceOf(StoppedError);
    expect(gate.count).toBe(1);
  });

  test("等着重试的时候停了，不再重试", async () => {
    const gate = fakeGate({ replies, faults: ["429"], waitMs: 5_000 });
    const stop = new AbortController();
    const asking = gate.json(ask(), caller({ signal: stop.signal }));
    setTimeout(() => stop.abort(), 20);
    await expect(asking).rejects.toBeInstanceOf(StoppedError);
    expect(gate.count).toBe(1);
  });

  test("提问点了停：已经发出去的也马上断开，不重试、不换备用，边查边问的也一样", async () => {
    const gate = fakeGate({ replies: { ...replies, 写稿: "好" }, latency: 3_000 });
    for (const use of [(who: Caller) => gate.json(ask(), who), (who: Caller) => gate.chat("起草", who).primary.invoke([["system", "# 任务：写稿"], ["user", "写"]])]) {
      gate.reset();
      const stop = new AbortController();
      const who = caller({ signal: stop.signal, cutOnStop: true });
      const began = performance.now();
      const asking = use(who);
      await vi.waitFor(() => expect(gate.count).toBe(1));
      stop.abort();
      await expect(asking).rejects.toBeInstanceOf(StoppedError);
      expect(performance.now() - began).toBeLessThan(2_000);
      expect([gate.count, who.entries]).toEqual([1, []]);
    }
  });

  test("自己断开的那一次读不到用量，按发出去的字数估一笔；还没发出去的不记", async () => {
    const bills: number[] = [];
    const stop = new AbortController();
    const send: Send = (_url, init) => new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)));
    const gate = openGate({ ...quick, max: 1, timeoutMs: 60_000, send, spend: yuan => { if (yuan) bills.push(yuan); return null; } });
    const who = caller({ signal: stop.signal, cutOnStop: true });
    const long = ask({ use: "回答", user: "东段".repeat(50_000) });
    const both = [gate.json(long, who), gate.json(long, who)].map(p => p.catch((e: Error) => e));
    await sleep(20);
    stop.abort();
    for (const error of await Promise.all(both)) expect(error).toBeInstanceOf(StoppedError);
    expect(bills).toHaveLength(1);
    // 10 万个汉字约 6 万 token，每百万 4.5 元，高峰加倍
    expect(bills[0]!).toBeGreaterThan(0.2);
    expect(bills[0]!).toBeLessThan(0.7);
  });
});

describe("发出去的内容和日志", () => {
  const capture = async (use: (gate: ModelGate) => Promise<unknown>) => {
    let body: Record<string, unknown> = {};
    await use(openGate({ ...quick, send: async (_u, init) => { body = JSON.parse(String(init.body)); return ok('{"hello":"好"}'); } }));
    return body;
  };

  test("关掉思考，要 JSON，固定的说明在最前面", async () => {
    const body = await capture(g => g.json(ask(), caller()));
    expect(body).toMatchObject({ model: FLASH, thinking: { type: "disabled" }, response_format: { type: "json_object" } });
    expect((body.messages as { role: string }[]).map(m => m.role)).toEqual(["system", "user"]);
  });

  test("图片跟着问题一起发", async () => {
    const body = await capture(g => g.json(ask({ use: "看图", images: [{ mime: "image/png", base64: "QUJD" }] }), caller()));
    expect(JSON.stringify(body.messages)).toContain("data:image/png;base64,QUJD");
  });

  test("Key 不会出现在日志和报错里", async () => {
    const key = "sk-very-secret-1234";
    const who = caller();
    const gate = openGate({ ...quick, apiKey: key, send: async () => { throw new Error(`bad header: Bearer ${key}`); } });
    const error = await gate.json(ask(), who).catch((e: Error) => e);
    expect(`${JSON.stringify(who.entries)}${(error as Error).message}`).not.toContain("secret");
    expect(who.entries).toHaveLength(4);
  });

  test("没填 Key 时一个请求都不发，说清楚为什么", async () => {
    let sent = 0;
    const gate = openGate({ ...quick, apiKey: "", send: async () => { sent++; return ok("{}"); } });
    const who = caller();
    await expect(gate.json(ask(), who)).rejects.toThrow("这个要找管理的人");
    expect(who.entries[0]!.text).toContain("还没有填模型的 Key");
    expect(sent).toBe(0);
  });

  test("每次按官方价记一笔，回答不能用的也记：钱已经花了", async () => {
    const usage = { prompt_tokens: 1_000_000, prompt_cache_hit_tokens: 400_000, completion_tokens: 100_000 };
    const answers = ["", '{"hello":"好"}'];
    const bills: number[] = [];
    vi.useFakeTimers({ now: Date.parse("2026-12-26T10:00:00+08:00"), toFake: ["Date"] }); // 周六，不算高峰
    try {
      const gate = openGate({
        ...quick, spend: yuan => { if (yuan) bills.push(yuan); return null; },
        send: async () => Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: answers.shift() } }], usage }),
      });
      await gate.json(ask(), caller());
    } finally {
      vi.useRealTimers();
    }
    // flash：40 万按缓存价 0.02，60 万按 1 元，输出 10 万按 4 元
    expect(bills.map(b => b.toFixed(3))).toEqual(["1.008", "1.008"]);
  });

  test("今天的钱花完了：一个请求都不发，把给使用者看的那句话带出来", async () => {
    let sent = 0;
    let left = 1;
    const gate = openGate({ ...quick, spend: () => (left > 0 ? null : "今天的模型费用到上限了"), send: async () => { sent++; left--; return ok('{"hello":"好"}'); } });
    const who = caller();
    expect(await gate.json(ask(), who)).toEqual({ hello: "好" });
    await expect(gate.json(ask(), who)).rejects.toMatchObject({ name: "ModelsDownError", message: "今天的模型费用到上限了" });
    await expect(gate.chat("起草", who).primary.invoke([["user", "写"]])).rejects.toThrow("今天的模型费用到上限了");
    expect(sent).toBe(1);
  });

  test("记下用了多少字、按缓存价算了多少", async () => {
    const who = caller();
    await fakeGate({ replies }).json(ask(), who);
    expect(who.entries[0]).toMatchObject({ step: "读", tokens: { input: 100, cached: 64, output: 20 } });
    expect(who.entries[0]!.at).toMatch(/\+08:00$/);
  });
});

describe("给 createAgent 用的模型", () => {
  test("同样过闸口、会重试，主模型不行时由备用接上", async () => {
    const gate = fakeGate({ down: "主模型", replies: { 写稿: "好" } });
    const who = caller();
    const { primary, backup } = gate.chat("起草", who);
    await expect(primary.invoke([["system", "# 任务：写稿"], ["user", "写"]])).rejects.toBeInstanceOf(ModelsDownError);
    expect((await backup.invoke([["system", "# 任务：写稿"], ["user", "写"]])).text).toBe("好");
    expect(gate.requests.map(r => r.model)).toEqual([PRIMARY.起草, PRIMARY.起草, FLASH]);
    expect(who.entries.map(e => e.usedFallback)).toEqual([false, false, true]);
  });
});
