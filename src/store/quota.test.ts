import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openStore } from "./db";
import { beijing } from "./time";

const at = (time: string) => vi.setSystemTime(Date.parse(time));
const open = () => openStore(":memory:");

beforeEach(() => {
  vi.useFakeTimers();
  at("2026-12-25T23:40:00+08:00");
  vi.stubEnv("RUNS_PER_HOUR", "3");
  vi.stubEnv("ASKS_PER_HOUR", "2");
  vi.stubEnv("RUNS_PER_DAY", "5");
  vi.stubEnv("ASKS_PER_DAY", "4");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test("写出来的时间是北京时间，不受电脑时区影响", () => {
  expect(beijing(Date.parse("2026-12-25T16:05:09Z"))).toBe("2026-12-26T00:05:09+08:00");
  expect(beijing()).toBe("2026-12-25T23:40:00+08:00");
});

test("每人每小时：到了上限就说清楚还要等多久，到整点重新算", () => {
  const store = open();
  expect([1, 2, 3].map(() => store.takeQuota("甲", "整理"))).toEqual([2, 1, 0].map(left => ({ ok: true, left, message: null })));
  expect(store.takeQuota("甲", "整理")).toEqual({ ok: false, left: 0, message: "这个小时已经整理了 3 次，20 分钟以后可以再来。" });
  at("2026-12-25T23:59:59+08:00");
  expect(store.takeQuota("甲", "整理").ok).toBe(false);
  at("2026-12-26T00:00:00+08:00");
  expect(store.takeQuota("甲", "整理")).toMatchObject({ ok: true, left: 2 });
});

test("只看不扣：看几次都不少，扣完了也看得出来", () => {
  const store = open();
  for (let i = 0; i < 5; i++) expect(store.takeQuota("甲", "整理", 0)).toEqual({ ok: true, left: 3, message: null });
  expect(store.takeQuota("甲", "整理", 1).left).toBe(2);
  expect(store.takeQuota("甲", "整理", 0).left).toBe(2);
  for (let i = 0; i < 2; i++) store.takeQuota("甲", "整理");
  expect(store.takeQuota("甲", "整理", 0)).toEqual({ ok: false, left: 0, message: "这个小时已经整理了 3 次，20 分钟以后可以再来。" });
  expect(store.takeQuota("乙", "整理", 0).left).toBe(2); // 全站今天只剩 2 次
});

test("整理和提问分开算，每个人也分开算", () => {
  const store = open();
  for (let i = 0; i < 3; i++) store.takeQuota("甲", "整理");
  expect(store.takeQuota("甲", "提问")).toMatchObject({ ok: true, left: 1 });
  expect(store.takeQuota("甲", "提问")).toMatchObject({ ok: true, left: 0 });
  expect(store.takeQuota("甲", "提问")).toMatchObject({ ok: false, message: expect.stringContaining("提问了 2 次") });
  expect(store.takeQuota("乙", "整理")).toMatchObject({ ok: true, left: 1 }); // 全站今天只剩 2 次
});

test("全站每天：按北京时间零点重新算，不是这台电脑的零点", () => {
  const store = open();
  at("2026-12-25T17:59:00+08:00"); // 夏威夷 12-24 23:59
  expect(["甲", "乙", "丙", "丁", "戊"].map(visitor => store.takeQuota(visitor, "整理").ok)).toEqual([true, true, true, true, true]);
  expect(store.takeQuota("己", "整理")).toMatchObject({ ok: false, left: 0, message: expect.stringContaining("明天") });
  expect(store.takeQuota("己", "提问").ok).toBe(true); // 提问另外算
  at("2026-12-25T18:01:00+08:00"); // 夏威夷已经是第二天，北京还是 25 日
  expect(store.takeQuota("己", "整理").ok).toBe(false);
  at("2026-12-26T00:00:00+08:00");
  expect(store.takeQuota("己", "整理").ok).toBe(true);
});

test("提问也有全站每天的上限：换很多个访客来刷，到数就停，整理不受影响", () => {
  const store = open();
  expect(["甲", "乙", "丙", "丁"].map(visitor => store.takeQuota(visitor, "提问").ok)).toEqual([true, true, true, true]);
  expect(store.takeQuota("戊", "提问")).toMatchObject({ ok: false, left: 0, message: expect.stringContaining("今天大家一共提问了 4 次") });
  expect(store.takeQuota("戊", "整理").ok).toBe(true);
  at("2026-12-26T00:00:00+08:00");
  expect(store.takeQuota("戊", "提问").ok).toBe(true);
});

test("清空自己的数据，不会把次数也清掉", () => {
  const store = open();
  store.openVisitor("甲");
  for (let i = 0; i < 3; i++) store.takeQuota("甲", "整理");
  store.resetVisitor("甲");
  expect(store.takeQuota("甲", "整理").ok).toBe(false);
});

test("没填环境变量用默认的数；填 0 就是一次都不让用", () => {
  const store = open();
  for (const name of ["RUNS_PER_HOUR", "ASKS_PER_HOUR", "RUNS_PER_DAY", "ASKS_PER_DAY"]) vi.stubEnv(name, "");
  expect([store.takeQuota("甲", "整理").left, store.takeQuota("甲", "提问").left]).toEqual([9, 59]);
  vi.stubEnv("RUNS_PER_DAY", "0");
  expect(store.takeQuota("甲", "整理").ok).toBe(false);
});

test("全站每天几元：记到上限就谁都不能再整理、再提问，说清明天可以再来；北京时间零点重新算", () => {
  vi.stubEnv("YUAN_PER_DAY", "0.5");
  const store = open();
  expect(store.spend()).toBeNull();
  expect(store.spend(0.4999)).toBeNull();
  expect(store.takeQuota("甲", "整理").ok).toBe(true);
  const full = store.spend(0.0001);
  expect(full).toBe("今天的模型费用到上限了，明天可以再来。现在可以先看已有的结果。");
  for (const what of ["整理", "提问"] as const) expect(store.takeQuota("乙", what)).toEqual({ ok: false, left: 0, message: full });
  at("2026-12-26T00:00:00+08:00");
  expect(store.spend()).toBeNull();
  expect(store.takeQuota("乙", "提问").ok).toBe(true);
});

test("一次不到一厘的也记得住，不会都舍成 0；没填环境变量就是 3 元，填 0 就是一次都不让用", () => {
  vi.stubEnv("YUAN_PER_DAY", "0.001");
  const store = open();
  for (let i = 0; i < 9; i++) expect(store.spend(0.0001)).toBeNull();
  expect(store.spend(0.0001)).not.toBeNull();
  vi.stubEnv("YUAN_PER_DAY", "");
  expect(store.spend(2.99)).toBeNull();
  expect(store.spend(0.01)).not.toBeNull();
  vi.stubEnv("YUAN_PER_DAY", "0");
  expect(open().spend()).not.toBeNull();
});
