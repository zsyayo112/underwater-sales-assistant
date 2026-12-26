// 长对话那一套外壳，用假模型走一遍，不花钱：测的要和线上的一样。
import { afterAll, expect, test, vi } from "vitest";
import { ANSWER } from "../../src/agent/prompts";
import { readChat, runChat } from "./chat";
import { openMeter } from "./meter";

const longest = vi.hoisted(() => [] as (number | undefined)[]);
vi.mock("../../src/agent/fake", async original => {
  const real = await original<typeof import("../../src/agent/fake")>();
  return {
    ...real,
    fakeGate(options?: Parameters<typeof real.fakeGate>[0]) {
      const gate = real.fakeGate(options);
      const { chat } = gate;
      return Object.defineProperties(Object.create(gate), { chat: { value: (...args: Parameters<typeof chat>) => { longest.push(args[2]); return chat(...args); } } });
    },
  };
});
afterAll(() => { for (const name of ["RUNS_PER_HOUR", "RUNS_PER_DAY", "ASKS_PER_HOUR", "ASKS_PER_DAY"]) delete process.env[name]; });

test("50 句都问得完；最多写多长，一路传到闸口", async () => {
  const { turns, untouched } = await runChat(openMeter(true), true, () => {}, () => {});
  expect(turns.map(turn => turn.error)).toEqual(readChat().turns.map(() => null));
  expect(turns.some(turn => turn.hasSummary)).toBe(true);
  expect(untouched).toBe(true);
  expect(ANSWER.longest).toBeGreaterThan(0);
  expect(new Set(longest)).toEqual(new Set([ANSWER.longest]));
}, 60_000);
