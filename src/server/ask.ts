// 问助手：带上最近的对话去查资料，答完存好，再把太早的对话压成摘要。
import { answer, summarize } from "../agent/answer";
import type { Ask } from "../shared/api";
import type { Caller } from "../shared/contracts";
import type { ChatTurn } from "../shared/types";
import { beijing } from "../store/time";
import { assistant } from "./assistant";
import { Refusal } from "./errors";

/** 一问一答算两句。没压过的攒到 30 句，就把前面的压掉，留最近 10 轮 */
const PRESS_AT = 30;
const KEEP = 20;
/** 摘要一直没压成时，也不能越带越多 */
const MOST = 40;

/** 还没压进摘要的那些 */
export function notPressed(turns: ChatTurn[], upTo: string | null): ChatTurn[] {
  return turns.slice(turns.findIndex(turn => turn.id === upTo) + 1);
}

export async function ask(visitor: string, { projectId, question }: Ask): Promise<ChatTurn> {
  const { store, gate } = assistant();
  const quota = store.takeQuota(visitor, "提问");
  if (!quota.ok) throw new Refusal("too_many", quota.message!);

  const settings = store.settings(visitor);
  const now = settings.now ?? beijing();
  const caller: Caller = { visitorId: visitor, pretendPrimaryDown: settings.pretendPrimaryDown };
  const { turns, summary, summarizedUpTo } = store.chat(visitor, projectId);
  const recent = notPressed(turns, summarizedUpTo).slice(-MOST);
  const lookup = store.lookup(visitor, { projectId, to: "林可" });
  const { text, quotes, suggestMaterial } = await answer({ question, now, lookup, recent, summary }, gate, caller);

  // 答出来了才存。没答出来，那句话还留在输入框里，不会存进去一句没人答的
  store.addChatTurn(visitor, { projectId, role: "林可", text: question, at: now, quotes: [], suggestMaterial: null });
  const reply = store.addChatTurn(visitor, { projectId, role: "助手", text, at: now, quotes, suggestMaterial });
  void press(visitor, projectId, caller).catch(error => console.error("这次没压成摘要，下次再试", error));
  return reply;
}

/** 不让林可等，答完以后在后台做 */
async function press(visitor: string, projectId: string, caller: Caller): Promise<void> {
  const { store, gate } = assistant();
  const { turns, summary, summarizedUpTo } = store.chat(visitor, projectId);
  const waiting = notPressed(turns, summarizedUpTo);
  if (waiting.length <= PRESS_AT) return;
  const older = waiting.slice(0, -KEEP);
  store.saveChatSummary(visitor, projectId, await summarize(older, summary, gate, caller), older.at(-1)!.id);
}
