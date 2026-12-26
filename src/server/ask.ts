// 问助手：先登记，马上告诉网页"在答"；再在后台带上最近的对话去查资料，答好了才存进对话。
import { answer } from "../agent/answer";
import { ASK_ADMIN, BAD_ANSWER, isDown, realError } from "../agent/errors";
import type { Ask, AskView } from "../shared/api";
import type { ChatTurn } from "../shared/types";
import { beijing } from "../store/time";
import { answeringBy, askingIn, type Asking, begin, end, find } from "./asking";
import { assistant } from "./assistant";
import { Refusal } from "./errors";
import { notPressed, press } from "./press";
import { mustHaveProject } from "./projects";
import { connect } from "./state";

/** 摘要一直没压成时，也不能越带越多 */
const MOST = 40;
/** 平常十来秒。过了这么久还没好，多半是模型那边卡住了，不让她一直干等 */
const LONGEST_MS = 90_000;

export function startAsk(visitor: string, input: Ask): AskView {
  // 网页没等到回音会重发，编号还是那一个：不重答。停比登记先到时，这里还不知道问的是什么，所以照这次的填
  const known = find(visitor, input.id);
  if (known) return { ...known.view, projectId: input.projectId, question: input.question };

  mustHaveProject(visitor, input.projectId);
  if (askingIn(visitor, input.projectId)?.state === "在答") throw new Refusal("too_many", "上一句还没答完。");
  // 先看次数，答好了才扣：没答成的、停了的、服务重启丢了的，都不用再退。正在答的先占着名额，不然连着问很多句都能过
  const quota = assistant().store.takeQuota(visitor, "提问", 0);
  if (!quota.ok) throw new Refusal("too_many", quota.message!);
  if (quota.left <= answeringBy(visitor)) throw new Refusal("too_many", "剩下的次数只够正在答的那几句，等答完再试。");

  const asking = begin(visitor, input);
  const now = structuredClone(asking.view);
  void answerIt(asking);
  return now;
}

/** 做到哪了 */
export function seeAsk(visitor: string, id: string): AskView {
  const asking = find(visitor, id);
  if (!asking || asking.hidden) throw new Refusal("not_found", "刚才那句没答完，再问一次。");
  return asking.view;
}

/** 问一句，等到答完。评测用，走的和网页是同一套 */
export async function askAndWait(visitor: string, input: Ask): Promise<ChatTurn> {
  startAsk(visitor, input);
  const { view, reply } = find(visitor, input.id)!;
  const turn = await reply;
  if (!turn) throw new Error(view.error!);
  return turn;
}

async function answerIt(asking: Asking): Promise<void> {
  const { view, room, line } = asking;
  const { projectId, question } = view;
  const { store, gate, copies } = assistant();
  const timer = setTimeout(() => end(asking, { state: "没答成", error: "太久了，没答成。", canRetry: true }), LONGEST_MS);
  try {
    const settings = store.settings(room, projectId);
    const now = settings.now ?? beijing();
    const { turns, summary, summarizedUpTo } = store.chat(room, projectId);
    const { text, quotes, suggestMaterial } = await answer({
      question, now, summary,
      recent: notPressed(turns, summarizedUpTo).slice(-MOST),
      lookup: store.lookup(room, { projectId, to: "林可" }),
      // 和页面上看到的一样：等的回话到了，就说轮到它了，不再说在等
      todos: connect(store.knowledge(room, projectId).todos).filter(todo => !todo.removed),
      tell(progress) {
        if ("looked" in progress) view.looked.push(progress.looked);
        else view.fixing = true;
      },
    }, gate, { visitorId: room, pretendPrimaryDown: settings.pretendPrimaryDown, signal: line.signal, cutOnStop: true });

    // 等的时候点了停、超时了、恢复过示例，都已经不是"在答"。从这里到标成"答好了"是一口气做完的，中间插不进别的
    if (view.state !== "在答") return;
    const [, reply] = store.addChatPair(room,
      { projectId, role: "林可", text: question, at: now, quotes: [], suggestMaterial: null },
      { projectId, role: "助手", text, at: now, quotes, suggestMaterial });
    end(asking, { state: "答好了" }, reply);
    copies?.changed(); // 请求早就结束了，没人替它通知备份
    store.takeQuota(room, "提问");
    void press(room, projectId);
  } catch (error) {
    if (line.signal.aborted) return; // 是我们自己断开的
    console.error("这一句没答成", error);
    end(asking, { state: "没答成", ...whyFailed(error) });
  } finally {
    clearTimeout(timer);
  }
}

/** 给她看的话。模型自己说的原因里有"Key"这样的词，只写进日志 */
function whyFailed(raw: unknown): Pick<AskView, "error" | "canRetry"> {
  const spentUp = assistant().store.spend();
  if (spentUp) return { error: spentUp, canRetry: false };
  const error = realError(raw);
  const isBusy = isDown(error) && ![BAD_ANSWER, ASK_ADMIN].includes(error.message);
  return { error: isBusy ? "没答成，模型现在太忙。" : "没答成，出了点问题。", canRetry: true };
}
