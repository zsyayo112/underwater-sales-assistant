// 用哪两个模型，各要多少钱。
import type { RunLog } from "../shared/types";

export const FLASH = "deepseek-flash";
export const PRO = "deepseek-v4-pro";

/** 每百万 token 多少元，空闲时段的价。出处：https://api-docs.deepseek.com/zh-cn/quick_start/pricing ，2026-12-25 查的 */
const PRICES: Record<string, { cached: number; input: number; output: number }> = {
  [FLASH]: { cached: 0.02, input: 1, output: 4 },
  [PRO]: { cached: 0.15, input: 4.5, output: 13.5 },
};

/** 高峰时段价钱是两倍：北京时间周一到周五 9:00-12:00、14:00-18:00。法定节假日不算高峰，这里认不出来，那几天会算贵 */
export function isPeak(at: string): boolean {
  const day = new Date(`${at.slice(0, 10)}T00:00:00Z`).getUTCDay();
  const clock = at.slice(11, 16);
  return day >= 1 && day <= 5 && ((clock >= "09:00" && clock < "12:00") || (clock >= "14:00" && clock < "18:00"));
}

/** 问一次花了多少元。at 是北京时间；input 里已经包含 cached */
export function yuanFor(model: string | null, { input, cached, output }: NonNullable<RunLog["tokens"]>, at: string): number {
  const price = PRICES[model ?? ""];
  if (!price) throw new Error(`价格表里没有 ${model}，先到 src/agent/prices.ts 补上`);
  const yuan = (cached * price.cached + (input - cached) * price.input + output * price.output) / 1_000_000;
  return isPeak(at) ? yuan * 2 : yuan;
}
