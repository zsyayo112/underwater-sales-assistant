const EIGHT_HOURS = 8 * 3_600_000;

/** 北京时间，例如 2026-12-18T13:52:00+08:00。先拨快 8 小时再按 UTC 读，就和电脑自己的时区无关 */
export function beijing(ms = Date.now()): string {
  return new Date(ms + EIGHT_HOURS).toISOString().slice(0, 19) + "+08:00";
}
