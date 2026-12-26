// 上限：每人每小时几次、全站每天几次、全站每天几元。按北京时间的整点和零点重新算。
import type { DatabaseSync } from "node:sqlite";
import type { Store } from "../shared/contracts";
import { atomic } from "./tables";
import { beijing } from "./time";

const EVERYONE = "全站";

/** 环境变量的名字，和没填时用几次 */
const LIMITS = {
  整理: { perHour: ["RUNS_PER_HOUR", 10], perDay: ["RUNS_PER_DAY", 200] },
  提问: { perHour: ["ASKS_PER_HOUR", 60], perDay: ["ASKS_PER_DAY", 500] },
} as const;
/** 谁都能打开这个网页，换个浏览器就算一个新访客。次数管不住花费：整理一次可能只要几分钱，也可能带着上千份材料，所以钱另外封顶 */
const YUAN_PER_DAY = ["YUAN_PER_DAY", 3] as const;
/** 一次请求常常不到一厘钱，按百万分之一元记 */
const PARTS = 1_000_000;

/** 用的时候才读环境变量，改了马上生效。0 表示一次都不让用 */
function limit([name, usual]: readonly [string, number]): number {
  const set = process.env[name]?.trim();
  return set && Number.isFinite(Number(set)) ? Number(set) : usual;
}

/** 带 yuan 是记一笔，不带是问还能不能花。能就返回 null，不能就返回给使用者看的一句话 */
export function spend(db: DatabaseSync, yuan = 0): string | null {
  const day = beijing().slice(0, 10);
  if (yuan > 0) db.prepare("insert into quota(who, what, slot, used) values(?, '花费', ?, ?) on conflict do update set used = used + excluded.used").run(EVERYONE, day, Math.ceil(yuan * PARTS));
  const used = Number(db.prepare("select used from quota where who = ? and what = '花费' and slot = ?").get(EVERYONE, day)?.used ?? 0);
  return used < limit(YUAN_PER_DAY) * PARTS ? null : "今天的模型费用到上限了，明天可以再来。现在可以先看已有的结果。";
}

/** count 传 0 只看不扣 */
export function takeQuota(db: DatabaseSync, visitor: string, what: "整理" | "提问", count: 0 | 1 = 1): ReturnType<Store["takeQuota"]> {
  const spentUp = spend(db);
  if (spentUp) return { ok: false, left: 0, message: spentUp };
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
