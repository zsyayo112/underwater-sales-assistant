// 给模型闸口套一层，记下每次请求：哪一步、哪个模型、多少 token、几点，再按官方价格算钱。
import { fakeGate } from "../../src/agent/fake";
import { FLASH, openGate, PRO, type Send } from "../../src/agent/model";
import type { Caller, ModelGate, ModelUse } from "../../src/shared/contracts";
import type { RunLog } from "../../src/shared/types";

/** 一次发出去的请求，没成的也算 */
export type Asked = RunLog & { use: ModelUse };

export interface Meter {
  gate: ModelGate;
  requests: Asked[];
  /** 每次请它读材料，问的是什么。重试不另算 */
  reads: string[];
  /** 从上次看到现在，同一时刻最多几个请求在路上 */
  mostAtOnce(): number;
  /** 还有几次没问完 */
  waiting(): number;
}

/** 假模型每次装作要想多久 */
const FAKE_LATENCY = 20;

export function openMeter(fake: boolean): Meter {
  const { gate, mostAtOnce } = fake ? fakeModel() : realModel();
  const requests: Asked[] = [];
  const reads: string[] = [];
  let waiting = 0;
  const noting = (use: ModelUse, caller: Caller): Caller => ({
    ...caller,
    log(entry) {
      if (entry.ms !== null) requests.push({ ...entry, use }); // 没有用时的，是还没发出去就没成
      caller.log?.(entry);
    },
  });
  return {
    requests, reads, mostAtOnce,
    waiting: () => waiting,
    gate: {
      async json(req, caller) {
        if (req.use === "读") reads.push(req.user);
        waiting++;
        try {
          return await gate.json(req, noting(req.use, caller));
        } finally {
          waiting--;
        }
      },
      chat: (use, caller) => gate.chat(use, noting(use, caller)),
    },
  };
}

function fakeModel() {
  // 默认等 80 毫秒就算超时，电脑一忙就会误报，多算请求，所以放宽
  const gate = fakeGate({ latency: FAKE_LATENCY, timeoutMs: 60_000 });
  return {
    gate,
    mostAtOnce() {
      const most = gate.maxAtOnce;
      gate.reset();
      return most;
    },
  };
}

function realModel() {
  let now = 0;
  let most = 0;
  const send: Send = async (url, init) => {
    most = Math.max(most, ++now);
    try {
      const reply = await fetch(url, init);
      return new Response(await reply.text(), { status: reply.status }); // 整个回答读完才算回来
    } finally {
      now--;
    }
  };
  return {
    gate: openGate({ send }),
    mostAtOnce() {
      const before = most;
      most = now;
      return before;
    },
  };
}

// ---------- 花了多少钱 ----------

/** 每百万 token 多少元，空闲时段的价。出处：https://api-docs.deepseek.com/zh-cn/quick_start/pricing ，2026-12-25 查的 */
export const PRICES: Record<string, { cached: number; input: number; output: number }> = {
  [FLASH]: { cached: 0.02, input: 1, output: 4 },
  [PRO]: { cached: 0.15, input: 4.5, output: 13.5 },
};

/** 高峰时段价钱是两倍：北京时间周一到周五 9:00-12:00、14:00-18:00。法定节假日不算高峰，这里认不出来，那几天会算贵 */
export function isPeak(at: string): boolean {
  const day = new Date(`${at.slice(0, 10)}T00:00:00Z`).getUTCDay();
  const clock = at.slice(11, 16);
  return day >= 1 && day <= 5 && ((clock >= "09:00" && clock < "12:00") || (clock >= "14:00" && clock < "18:00"));
}

export interface Bill {
  requests: number;
  /** 其中有几次是重试，或者换了备用模型 */
  retried: number;
  /** 其中有几次在高峰时段，按两倍算 */
  peak: number;
  steps: Partial<Record<ModelUse, number>>;
  /** input 里已经包含 cached */
  tokens: { input: number; cached: number; output: number };
  yuan: number;
}

export function billFor(requests: Asked[]): Bill {
  const bill: Bill = { requests: requests.length, retried: 0, peak: 0, steps: {}, tokens: { input: 0, cached: 0, output: 0 }, yuan: 0 };
  for (const { at, use, model, tries, tokens } of requests) {
    bill.steps[use] = (bill.steps[use] ?? 0) + 1;
    if (tries > 1) bill.retried++;
    const peak = isPeak(at);
    if (peak) bill.peak++;
    if (!tokens) continue;
    for (const kind of ["input", "cached", "output"] as const) bill.tokens[kind] += tokens[kind];
    const price = PRICES[model ?? ""];
    if (!price) throw new Error(`价格表里没有 ${model}，先到 eval/hard/meter.ts 补上`);
    const yuan = (tokens.cached * price.cached + (tokens.input - tokens.cached) * price.input + tokens.output * price.output) / 1_000_000;
    bill.yuan += peak ? yuan * 2 : yuan;
  }
  return bill;
}
