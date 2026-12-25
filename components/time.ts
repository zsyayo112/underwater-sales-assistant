// 时间一律按北京时间算。不用 getDate()、getHours() 这类本地方法：电脑时区不是北京时会差一天。
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const BEIJING = 8 * HOUR;
const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

const isDateOnly = (time: string) => !time.includes("T");

/** 只写了日期的，取那天零点 */
export function toMs(time: string): number {
  return Date.parse(isDateOnly(time) ? `${time}T00:00:00+08:00` : time);
}

export function toIso(ms: number): string {
  return `${new Date(ms + BEIJING).toISOString().slice(0, 19)}+08:00`;
}

const dayNumber = (ms: number) => Math.floor((ms + BEIJING) / DAY);
const clock = (ms: number) => toIso(ms).slice(11, 16);

/** 12/18 周五 */
function dayText(ms: number): string {
  const day = new Date(ms + BEIJING);
  return `${day.getUTCMonth() + 1}/${day.getUTCDate()} ${WEEKDAYS[day.getUTCDay()]}`;
}

/** 12/18 周五 14:10；只知道日期就不写几点 */
export function formatTime(time: string): string {
  const ms = toMs(time);
  if (Number.isNaN(ms)) return time;
  return isDateOnly(time) ? dayText(ms) : `${dayText(ms)} ${clock(ms)}`;
}

/** 今天、明天、周一；一周以外才写日期 */
function nearDay(ms: number, now: number): string {
  const days = dayNumber(ms) - dayNumber(now);
  if (days === 0) return "今天";
  if (days === 1) return "明天";
  if (days === -1) return "昨天";
  return days > 1 && days < 7 ? dayText(ms).split(" ")[1]! : dayText(ms);
}

/** 往少了说：还剩 2 小时 50 分写成"2 小时"，不让人以为时间更多 */
function howLong(ms: number): string {
  if (ms >= 2 * DAY) return `${Math.floor(ms / DAY)} 天`;
  if (ms >= HOUR) return `${Math.floor(ms / HOUR)} 小时`;
  return `${Math.max(1, Math.floor(ms / MINUTE))} 分钟`;
}

export type Urgency = "过期" | "快到期" | "还早";

export interface DueInfo {
  urgency: Urgency;
  /** 周一 17:00 前 */
  when: string;
  /** 还有 3 天、过了 2 小时 */
  left: string;
}

/** 只写了日期的期限，算到那天结束 */
export function describeDue(due: string, now: number): DueInfo {
  const start = toMs(due);
  const end = isDateOnly(due) ? start + DAY : start;
  const left = end - now;
  const day = nearDay(start, now);
  return {
    urgency: left < 0 ? "过期" : left <= DAY ? "快到期" : "还早",
    when: isDateOnly(due) ? `${day}之内` : `${day} ${clock(start)} 前`,
    left: left < 0 ? `过了 ${howLong(-left)}` : `还有 ${howLong(left)}`,
  };
}

// ---------- 把"现在"往后拨 ----------

export interface NowChoice {
  time: string;
  why: string;
}

/** 几个现成的时间：明天上午、最近一个期限的前 1 小时和后 2 小时、最后一份材料刚到的时候 */
export function nowChoices(now: number, due: { time: string; title: string } | null, lastMaterial: string | null): NowChoice[] {
  const tomorrow = (dayNumber(now) + 1) * DAY - BEIJING + 9 * HOUR;
  const choices: NowChoice[] = [{ time: toIso(tomorrow), why: "明天上午" }];
  if (due) {
    choices.push({ time: toIso(toMs(due.time) - HOUR), why: `“${due.title}”只剩 1 小时` });
    choices.push({ time: toIso(toMs(due.time) + 2 * HOUR), why: `“${due.title}”过期 2 小时` });
  }
  if (lastMaterial) choices.push({ time: toIso(toMs(lastMaterial) + MINUTE), why: "刚收到最后一份材料" });
  return choices.filter(choice => Math.abs(toMs(choice.time) - now) > MINUTE);
}

/** 一堆时间里最晚的那个。只写了日期的不算 */
export function latestOf(times: (string | null)[]): string | null {
  const exact = times.filter(time => time !== null).filter(time => !isDateOnly(time));
  return exact.reduce<string | null>((late, time) => (late && toMs(late) >= toMs(time) ? late : time), null);
}

/** 时间输入框用的写法，例如 2026-12-18T14:10 */
export const toInput = (time: string | null) => (time ? (isDateOnly(time) ? `${time}T00:00` : toIso(toMs(time)).slice(0, 16)) : "");
export const fromInput = (value: string) => (value ? `${value}:00+08:00` : null);
