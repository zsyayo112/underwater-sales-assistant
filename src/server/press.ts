// 聊得久了，把太早的对话压成摘要。不让林可等，答完以后在后台做。
import { summarize } from "../agent/answer";
import type { ChatTurn } from "../shared/types";
import { assistant } from "./assistant";

/** 一问一答算两句。没压过的攒到 30 句，就把前面的压掉，留最近 10 轮 */
const PRESS_AT = 30;
const KEEP = 20;
/** 压不成就过四问再试。每问一句都重来，一次就白发四个请求；再晚，最早的几句就带不上了，见 ask.ts 的 MOST */
const WAIT_AFTER_FAIL = 8;

interface Press {
  room: string;
  /** 正在压的，断开用 */
  line: AbortController | null;
  /** 上次没压成时攒了几句 */
  failedAt: number;
}

// 和 assistant() 一样，放在 globalThis 上才是同一份
const shared = globalThis as typeof globalThis & { presses?: Map<string, Press> };
const all = () => (shared.presses ??= new Map());

/** 还没压进摘要的那些 */
export function notPressed(turns: ChatTurn[], upTo: string | null): ChatTurn[] {
  return turns.slice(turns.findIndex(turn => turn.id === upTo) + 1);
}

/** 一个项目同一时间只压一遍 */
export async function press(room: string, projectId: string): Promise<void> {
  const key = `${room} ${projectId}`;
  const last = all().get(key);
  if (last?.line) return;
  const { store, gate, copies } = assistant();
  const { turns, summary, summarizedUpTo } = store.chat(room, projectId);
  const waiting = notPressed(turns, summarizedUpTo);
  if (waiting.length <= PRESS_AT || (last && waiting.length < last.failedAt + WAIT_AFTER_FAIL)) return;

  const line = new AbortController();
  all().set(key, { room, line, failedAt: 0 });
  try {
    const older = waiting.slice(0, -KEEP);
    const { pretendPrimaryDown } = store.settings(room);
    const text = await summarize(older, summary, gate, { visitorId: room, pretendPrimaryDown, signal: line.signal, cutOnStop: true });
    if (line.signal.aborted) return; // 压的时候恢复过示例，这份摘要说的是清空以前的事
    store.saveChatSummary(room, projectId, text, older.at(-1)!.id);
    copies?.changed(); // 请求早就结束了，没人替它通知备份
    all().delete(key);
  } catch (error) {
    if (line.signal.aborted) return;
    all().set(key, { room, line: null, failedAt: waiting.length });
    console.error("这次没压成摘要，过几句再试", error);
  }
}

/** 恢复示例时，这间屋子里正在压的停掉，也忘掉上次没压成 */
export function stopPressing(room: string): void {
  for (const [key, one] of all()) {
    if (one.room !== room) continue;
    one.line?.abort();
    all().delete(key);
  }
}
