// 次数上限：每人每小时、全站每天。按北京时间的整点和零点重新算。
import type { DatabaseSync } from "node:sqlite";
import type { Store } from "../shared/contracts";
import { atomic } from "./tables";
import { beijing } from "./time";

const EVERYONE = "全站";

/** 环境变量的名字，和没填时用几次。全站每天的上限是用来管住花费的：谁都能打开这个网页，换个浏览器就算一个新访客 */
const LIMITS = {
  整理: { perHour: ["RUNS_PER_HOUR", 10], perDay: ["RUNS_PER_DAY", 200] },
  提问: { perHour: ["ASKS_PER_HOUR", 60], perDay: ["ASKS_PER_DAY", 500] },
} as const;

/** 用的时候才读环境变量，改了马上生效。0 表示一次都不让用 */
function limit([name, usual]: readonly [string, number]): number {
  const set = process.env[name]?.trim();
  return set && Number.isFinite(Number(set)) ? Number(set) : usual;
}

/** count 传 0 只看不扣 */
export function takeQuota(db: DatabaseSync, visitor: string, what: "整理" | "提问", count: 0 | 1 = 1): ReturnType<Store["takeQuota"]> {
  const now = beijing(); // 2026-12-18T13:52:00+08:00
  const hour = now.slice(0, 13);
  const day = now.slice(0, 10);
  const minutesLeft = 60 - Number(now.slice(14, 16));
  const perHour = limit(LIMITS[what].perHour);
  const perDay = limit(LIMITS[what].perDay);

  const rules = [
    { who: visitor, slot: hour, max: perHour, message: `这个小时已经${what}了 ${perHour} 次，${minutesLeft} 分钟以后可以再来。` },
    { who: EVERYONE, slot: day, max: perDay, message: `今天大家一共${what}了 ${perDay} 次，到上限了，明天可以再来。现在可以先看已有的结果。` },
  ];

  const read = db.prepare("select used from quota where who = ? and what = ? and slot = ?");
  const add = db.prepare("insert into quota(who, what, slot, used) values(?, ?, ?, 1) on conflict do update set used = used + 1");
  return atomic(db, () => {
    const left = rules.map(rule => rule.max - Number(read.get(rule.who, what, rule.slot)?.used ?? 0));
    const full = rules.find((_, i) => left[i]! <= 0);
    if (full) return { ok: false, left: 0, message: full.message };
    if (count) for (const rule of rules) add.run(rule.who, what, rule.slot);
    return { ok: true, left: Math.min(...left) - count, message: null };
  });
}
