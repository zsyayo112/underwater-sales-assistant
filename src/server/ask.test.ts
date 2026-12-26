// 提问：先登记，再来问进度，随时能停。回答是测试里自己给的，不经过模型。没答成、次数、恢复示例在 ask-fail.test.ts。
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { GET as seeAsk } from "@/app/api/ask/[id]/route";
import { GET as getState } from "@/app/api/state/route";
import { answer } from "../agent/answer";
import { AskView } from "../shared/api";
import { ModelsDownError } from "../shared/contracts";
import { result, todo } from "../store/testing";
import { askAndWait } from "./ask";
import { at, browser, emptyBackend, page, say, settle, stop, talk, type Waiting, waitingAnswers } from "./testing";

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

describe("登记和进度", () => {
  test("问了马上返回“在答”；查了什么一条条看得到；答好了才放进对话", async () => {
    const lin = browser();
    const id = randomUUID();
    const { data } = await say(lin, "船几点靠岸？", { id });
    expect(AskView.parse(data)).toEqual({ id, projectId: "bridge", question: "船几点靠岸？", state: "在答", looked: [], fixing: false, error: null, canRetry: false });
    waiting[0]!.input.tell!({ looked: { words: "靠岸", found: 0 } });
    waiting[0]!.input.tell!({ looked: { words: "船 时间", found: 2 } });
    waiting[0]!.input.tell!({ fixing: true });
    const now = { ...data, looked: [{ words: "靠岸", found: 0 }, { words: "船 时间", found: 2 }], fixing: true };
    expect((await lin(seeAsk, { id })).data).toEqual(now);
    expect(await page(lin)).toMatchObject({ asking: now, chat: [] });
    waiting[0]!.reply("三点靠岸。", { suggestMaterial: "船三点到" });
    await settle();
    expect((await lin(seeAsk, { id })).data).toEqual({ ...now, state: "答好了" });
    expect(await page(lin)).toMatchObject({ asking: null, chat: [{ role: "林可", text: "船几点靠岸？", suggestMaterial: null }, { role: "助手", text: "三点靠岸。", suggestMaterial: "船三点到" }] });
  });

  test("回答时带着：没去掉的待办、能断开的信号、断开时连发出去的也断", async () => {
    const lin = browser();
    const { visitor } = await lin(getState);
    backend.store.saveResult(visitor, "bridge", "r1", result({ todos: [todo("t1", "去码头"), todo("t2", "不去了", { removed: true })] }));
    await say(lin, "还要做什么？");
    expect(waiting[0]!.input.todos!.map(t => t.title)).toEqual(["去码头"]);
    expect(waiting[0]!.caller).toMatchObject({ cutOnStop: true, signal: { aborted: false } });
  });

  test("同一个编号发两遍，在答的时候、答完以后都是原来那一个：只答一次，只扣一次", async () => {
    const lin = browser();
    const id = randomUUID();
    const { data, visitor } = await say(lin, "船几点靠岸？", { id });
    const before = left(visitor);
    expect(await say(lin, "船几点靠岸？", { id })).toMatchObject({ status: 200, data });
    waiting[0]!.reply("三点。");
    await settle();
    expect((await say(lin, "船几点靠岸？", { id })).data.state).toBe("答好了");
    expect([waiting.length, before - left(visitor), await talk(lin)]).toEqual([1, 1, ["船几点靠岸？", "三点。"]]);
  });

  test("两个页面同时问同一个项目：后一句当场退回，答完才能问；换个项目可以一起问", async () => {
    const lin = browser();
    await lin(getState);
    const [first, second] = await Promise.all([say(lin, "先问的"), say(lin, "后问的")]);
    expect(first.status).toBe(200);
    expect(second).toMatchObject({ status: 429, data: { code: "too_many", message: "上一句还没答完。" } });
    expect((await say(lin, "水库水位多少", { project: "reservoir" })).status).toBe(200);
    waiting[1]!.reply("十二米。");
    waiting[0]!.reply("先答的");
    await settle();
    await say(lin, "后问的");
    waiting[2]!.reply("后答的");
    await settle();
    expect(await talk(lin)).toEqual(["先问的", "先答的", "后问的", "后答的"]);
    expect(await talk(lin, "reservoir")).toEqual(["水库水位多少", "十二米。"]);
  });

  test("按人找，不按屋子找：换到别的项目也问得到进度；别人问不到，服务重启过也是 404", async () => {
    const lin = browser();
    const id = randomUUID();
    await say(lin, "船几点靠岸？", { id });
    expect((await lin(seeAsk, { id, ...at("reservoir") })).data.question).toBe("船几点靠岸？");
    expect((await page(lin, "reservoir")).asking).toBeNull();
    for (const lost of [browser()(seeAsk, { id }), lin(seeAsk, { id: randomUUID() })])
      expect(await lost).toMatchObject({ status: 404, data: { code: "not_found", message: "刚才那句没答完，再问一次。" } });
    await stop(browser(), id); // 别人也停不了
    expect((await lin(seeAsk, { id })).data.state).toBe("在答");
  });

  test("答好的留 10 分钟；没答成、她还没处理的，过半天也还在", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const lin = browser();
    const [good, bad] = [randomUUID(), randomUUID()];
    await say(lin, "船几点靠岸？", { id: good });
    waiting[0]!.reply("三点。");
    await settle();
    await say(lin, "谁来接？", { id: bad });
    waiting[1]!.fail(new ModelsDownError("忙"));
    await settle();
    vi.setSystemTime(Date.now() + 9 * 60_000);
    expect((await lin(seeAsk, { id: good })).status).toBe(200);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    expect((await lin(seeAsk, { id: good })).status).toBe(404);
    vi.setSystemTime(Date.now() + 12 * 3_600_000);
    expect((await page(lin)).asking!.question).toBe("谁来接？");
  });

  test("项目找不到：当场就说，什么都不登记", async () => {
    expect(await say(browser(), "在吗", { project: "没有这个" })).toMatchObject({ status: 404, data: { code: "not_found" } });
    expect(waiting).toHaveLength(0);
  });

  test("后台存好以后，自己通知备份：那时请求早就结束了", async () => {
    await say(browser(), "船几点靠岸？");
    changed.mockClear();
    waiting[0]!.reply("三点。");
    await settle();
    expect(changed).toHaveBeenCalled();
  });

  test("评测用的 askAndWait 走同一套：等到答完，没答成就抛出给她看的那句话", async () => {
    backend.store.openVisitor("评测");
    const good = askAndWait("评测", { id: randomUUID(), projectId: "bridge", question: "一" });
    waiting[0]!.reply("好");
    expect(await good).toMatchObject({ role: "助手", text: "好" });
    const bad = askAndWait("评测", { id: randomUUID(), projectId: "bridge", question: "二" });
    waiting[1]!.fail(new ModelsDownError("忙"));
    await expect(bad).rejects.toThrow("没答成，模型现在太忙。");
  });
});

describe("停下", () => {
  test("马上停：请求断开，页面上没有了，什么都不存。模型已经问出去了，算一次", async () => {
    const lin = browser();
    const id = randomUUID();
    const { visitor } = await lin(getState);
    const before = left(visitor);
    await say(lin, "问错了", { id });
    expect(await stop(lin, id)).toMatchObject({ status: 200, data: {} });
    expect(waiting[0]!.caller.signal!.aborted).toBe(true);
    expect((await lin(seeAsk, { id })).status).toBe(404);
    waiting[0]!.reply("晚到的回答");
    await settle();
    expect(await page(lin)).toMatchObject({ asking: null, chat: [] });
    expect(left(visitor)).toBe(before - 1);
    // 收起一句没答成的、再点一次停，都不再算
    await stop(lin, id);
    expect(left(visitor)).toBe(before - 1);
    expect((await say(lin, "重新问")).status).toBe(200);
  });

  test("停和答完撞在一起，只能是其中一种", async () => {
    const lin = browser();
    const [stopped, answered] = [randomUUID(), randomUUID()];
    await say(lin, "先停", { id: stopped });
    const click = stop(lin, stopped);
    waiting[0]!.reply("差一点");
    await click;
    const chat = await talk(lin);
    expect([[], ["先停", "差一点"]]).toContainEqual(chat);
    expect((await lin(seeAsk, { id: stopped })).status).toBe(chat.length ? 200 : 404);

    await say(lin, "先答", { id: answered });
    waiting[1]!.reply("答到了");
    await settle();
    expect((await stop(lin, answered)).data).toEqual({});
    expect(await talk(lin)).toEqual([...chat, "先答", "答到了"]);
    expect((await lin(seeAsk, { id: answered })).data.state).toBe("答好了");
  });

  test("停过的、停比登记先到的，同一个编号晚到了也不再答", async () => {
    const lin = browser();
    const id = randomUUID();
    await stop(lin, id);
    expect((await say(lin, "晚到的", { id })).data).toMatchObject({ id, question: "晚到的", state: "没答成", canRetry: true });
    expect([waiting.length, (await page(lin)).asking]).toEqual([0, null]);
  });
});
