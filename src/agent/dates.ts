// 日期全部按北京时间算。电脑设在哪个时区都一样，所以只用 UTC 的方法，再加 8 小时。

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

const two = (n: number) => String(n).padStart(2, "0");

/** 只有日期的当成北京零点；没写时区的也当成北京时间，不能让系统按本地时区猜 */
function toMs(time: string): number {
  const full = /^\d{4}-\d{2}-\d{2}$/.test(time) ? `${time}T00:00:00` : time;
  return Date.parse(/(Z|[+-]\d{2}:?\d{2})$/.test(full) ? full : `${full}+08:00`);
}

export const isTime = (time: string) => /^\d{4}-\d{2}-\d{2}/.test(time) && !Number.isNaN(toMs(time));

/** 带时区的北京时间，例如 2026-01-05T09:30:00+08:00 */
export const stamp = (ms = Date.now()) => `${new Date(ms + 8 * HOUR).toISOString().slice(0, 19)}+08:00`;

/** 只有日期的保持原样，其他换成带时区的北京时间；看不懂就是 null */
export function tidyTime(time: string | null | undefined): string | null {
  if (!time || !isTime(time)) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(time) ? time : stamp(toMs(time));
}

/** 哪一天，例如 2026-01-05 */
export const dayOf = (time: string) => stamp(toMs(time)).slice(0, 10);

const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);

export const weekday = (day: string) => WEEKDAYS[new Date(dayMs(day)).getUTCDay()]!;

export const addDays = (day: string, n: number) => new Date(dayMs(day) + n * DAY).toISOString().slice(0, 10);

/** 比早晚。不知道时间的排在最前面，当成最旧的 */
export const compareTime = (a: string | null, b: string | null) => (a ? toMs(a) : 0) - (b ? toMs(b) : 0);

/** 给人看的写法，例如 1/5 周一 09:30 */
export function showTime(time: string | null): string {
  if (!time || !isTime(time)) return "时间不明";
  const day = dayOf(time);
  const clock = /^\d{4}-\d{2}-\d{2}$/.test(time) ? "" : ` ${stamp(toMs(time)).slice(11, 16)}`;
  return `${Number(day.slice(5, 7))}/${Number(day.slice(8))} ${weekday(day)}${clock}`;
}

const calendars = new Map<string, string>();

/** 从某天起往后几天的日历，让模型照着查"周一是几号"，不用自己算。每一段材料都要带一份，同一天的只算一次 */
export function calendar(from: string, days: number): string {
  const key = `${from} ${days}`;
  const text = calendars.get(key) ?? Array.from({ length: days }, (_, i) => addDays(from, i)).map(d => `${d} ${weekday(d)}`).join("，");
  calendars.set(key, text);
  return text;
}

function realDay(year: number, month: number, day: number): string | null {
  const text = `${year}-${two(month)}-${two(day)}`;
  const ms = dayMs(text);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === text ? text : null;
}

/** 只写了月和日时，取离 near 最近的那一年。12 月底说"1 月 4 日"是指明年 */
export function nearestYear(month: number, day: number, near: string): string | null {
  const year = Number(dayOf(near).slice(0, 4));
  const days = [year - 1, year, year + 1].map(y => realDay(y, month, day)).filter(d => d !== null);
  const distance = (d: string) => Math.abs(dayMs(d) - dayMs(dayOf(near)));
  return days.sort((a, b) => distance(a) - distance(b))[0] ?? null;
}

// ---------- 从文字里认日期 ----------

export interface DateMention {
  raw: string;
  day: string;
  /** 紧挨着写的周几，例如"1/5（周一）"；没写就是 null */
  saidWeekday: string | null;
  /** 月和日都写了。只写"8 号"的，可能是哪个月的，也可能是编号，拿不准 */
  full: boolean;
}

const DIGITS = "〇一二三四五六七八九";

/** 二十二 → 22，只管日期用得到的 1 到 31 */
function smallNumber(text: string): number {
  if (/^\d+$/.test(text)) return Number(text);
  const [tens, ones] = text.includes("十") ? text.split("十") : ["零", text];
  const digit = (c: string | undefined, empty: number) => (c ? Math.max(0, DIGITS.indexOf(c)) : empty);
  return text.includes("十") ? digit(tens, 1) * 10 + digit(ones, 0) : digit(ones, 0);
}

const N = "(\\d{1,2}|[一二三四五六七八九十]{1,3})";
const WEEK = "(?:周|星期|礼拜)([一二三四五六日天])";
const DATE = `(?:(\\d{4})\\s*[-/.年]\\s*)?${N}\\s*(?:[/月-])\\s*${N}\\s*(?:日|号)?`;
const NEAR = "[\\s,，、（(]{0,3}";
/** "周一、8 号墩那页"：后面跟着这些字，说的是编号，不是几号 */
const NOT_A_DAY = "(?!\\s*(?:那[页张座个份]|墩|楼|桥|桩|柱|孔|跨|梁|塔|坝|池|泵|机|车|船|门|线|表|图|页|段|位|点|缝|洞|井|样|照片|目录))";

const DATE_THEN_WEEK = new RegExp(`(?<![\\d./:-])${DATE}(?![\\d/:-])(?:${NEAR}${WEEK})?`, "g");
const WEEK_THEN_DATE = new RegExp(`${WEEK}${NEAR}(?:${DATE}(?![\\d/:-])|${N}\\s*(?:号|日)${NOT_A_DAY})`, "g");
const THEN_WEEK = new RegExp(`^${NEAR}${WEEK}`);
const DAY_THEN_WEEK = new RegExp(`(?<![\\d月/.-])${N}\\s*(?:号|日)${NEAR}${WEEK}`, "g");

const asWeekday = (c: string | undefined) => (c ? `周${c === "天" ? "日" : c}` : null);

function toDay(year: string | undefined, month: string | undefined, day: string | undefined, near: string) {
  if (!day) return null;
  const d = smallNumber(day);
  if (month) return year ? realDay(Number(year), smallNumber(month), d) : nearestYear(smallNumber(month), d, near);
  // 只说"22 号"，就是离得最近的那个 22 号
  const months = [-1, 0, 1].map(n => addDays(`${dayOf(near).slice(0, 7)}-15`, n * 30).slice(0, 7));
  const days = months.map(m => realDay(Number(m.slice(0, 4)), Number(m.slice(5)), d)).filter(x => x !== null);
  const distance = (x: string) => Math.abs(dayMs(x) - dayMs(dayOf(near)));
  return days.sort((a, b) => distance(a) - distance(b))[0] ?? null;
}

/** 找出文字里写明了几月几号的地方，顺便记下旁边写的周几 */
export function datesIn(text: string, near: string): DateMention[] {
  const found: DateMention[] = [];
  const add = (raw: string, day: string | null, week: string | undefined, full: boolean) => {
    if (day) found.push({ raw: raw.trim(), day, saidWeekday: asWeekday(week), full });
  };
  for (const m of text.matchAll(WEEK_THEN_DATE)) {
    // "周一，1/6（周二）"：日期后面有自己的周几，前面那个说的是另一天
    if (!THEN_WEEK.test(text.slice(m.index + m[0].length))) add(m[0], toDay(m[2], m[3], m[4] ?? m[5], near), m[1], Boolean(m[3]));
  }
  for (const m of text.matchAll(DATE_THEN_WEEK)) add(m[0], toDay(m[1], m[2], m[3], near), m[4], true);
  for (const m of text.matchAll(DAY_THEN_WEEK)) add(m[0], toDay(undefined, undefined, m[1], near), m[2], false);
  return found;
}

/**
 * 日期旁边的周几写错了的那几处。只管写明了几月几号的："先做 8 号，周一前发"里的 8 号可能是墩号，
 * 当成日期去改，会把对的期限改错一天。用顿号隔开的是两样东西，也不管。
 */
export const wrongWeekdays = (text: string, today: string) =>
  datesIn(text, today).filter(d => d.full && !d.raw.includes("、") && d.saidWeekday && d.saidWeekday !== weekday(d.day));

/** 把写错的周几改成对的 */
export const fixWeekdays = (text: string, today: string): string =>
  wrongWeekdays(text, today).reduce((t, d) => t.replace(d.raw, d.raw.replace(/(?:周|星期|礼拜)[一二三四五六日天]/, weekday(d.day))), text);

// ---------- 每一行是什么时候说的 ----------

const LINE_DATE = /^(?:(\d{4})\s*[-/年]\s*)?(\d{1,2})\s*[/月-]\s*(\d{1,2})(?:\s*日)?(?=$|[\s　｜|,，])/;
/** 聊天记录常见的两种写法："09:15　某某" 和 "某某 09:15" */
const LINE_CLOCK = /(?:^|^\S{1,20}[\s　]+)(\d{1,2}):(\d{2})(?::\d{2})?(?=$|[\s　])/;

/**
 * 聊天记录里每句话有自己的时间，不能都算成材料的时间，否则分不出谁先谁后。
 * 录音里的 [00:13] 是从头数的分秒，不是钟点，不管它。
 */
export function lineTimes(lines: string[], base: string | null): (string | null)[] {
  let day = base ? dayOf(base) : null;
  let clock: string | null = null;
  return lines.map(line => {
    const text = line.trim();
    const date = LINE_DATE.exec(text);
    const found = date && (date[1] ? realDay(Number(date[1]), Number(date[2]), Number(date[3])) : base && nearestYear(Number(date[2]), Number(date[3]), base));
    if (found) [day, clock] = [found, null];
    const time = LINE_CLOCK.exec(found ? text.slice(date![0].length).trim() : text);
    if (time && Number(time[1]) < 24 && Number(time[2]) < 60) clock = `${two(Number(time[1]))}:${time[2]}`;
    if (!day) return base;
    if (clock) return `${day}T${clock}:00+08:00`;
    // 这一天和材料是同一天，又没有更细的钟点，就用材料自己的时间
    return base && dayOf(base) === day ? base : day;
  });
}
