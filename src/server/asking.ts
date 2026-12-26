// 登记处：谁正在问什么、做到哪了。网页每秒来问一次，看的就是这里。
// 只放在内存里：线上只有一个进程，一问十来秒，不值得每一步都写库。服务重启就没了，网页会把字还给她。
import type { Ask, AskView } from "../shared/api";
import type { ChatTurn } from "../shared/types";
import { ownerOf } from "../store/seed";

const MINUTE = 60_000;
const KEEP_ENDED = 10 * MINUTE;
/** 没答成、她还没看到的，多留一阵。早早清掉，她问的那句话就找不回来了 */
const KEEP_FAILED = 24 * 60 * MINUTE;

export interface Asking {
  view: AskView;
  /** 在哪间屋子问的 */
  room: string;
  /** 停了、收起了：页面上不再提它，只留着认出同一个编号 */
  hidden: boolean;
  endedAt: number | null;
  /** 一断开，已经发出去的请求也跟着断 */
  line: AbortController;
  /** 等到答完。没答成就是 null，原因在 view.error 里 */
  reply: Promise<ChatTurn | null>;
  tellReply(reply: ChatTurn | null): void;
}

// 每个接口是分开打包的，放在 globalThis 上才是同一份，和 assistant() 一样
const shared = globalThis as typeof globalThis & { asking?: Map<string, Asking> };
const all = () => (shared.asking ??= new Map());

/** 按人找，不按屋子找：她换了项目，屋子就变了，正在答的那句还得问得到 */
const keyOf = (visitor: string, id: string) => `${ownerOf(visitor)} ${id}`;

const isAnswering = (asking: Asking) => asking.view.state === "在答";

function dropOld(): void {
  for (const [key, { view, hidden, endedAt }] of all()) {
    const keep = view.state === "没答成" && !hidden ? KEEP_FAILED : KEEP_ENDED;
    if (endedAt !== null && Date.now() - endedAt > keep) all().delete(key);
  }
}

export function find(visitor: string, id: string): Asking | undefined {
  dropOld();
  return all().get(keyOf(visitor, id));
}

export function begin(room: string, { id, projectId, question }: Ask): Asking {
  // 又问了一句，上一句没答成的就不用再摆着了
  for (const old of all().values()) if (old.room === room && old.view.projectId === projectId) putAway(old);
  const { promise, resolve } = Promise.withResolvers<ChatTurn | null>();
  const asking: Asking = {
    view: { id, projectId, question, state: "在答", looked: [], fixing: false, error: null, canRetry: false },
    room, hidden: false, endedAt: null, line: new AbortController(), reply: promise, tellReply: resolve,
  };
  all().set(keyOf(room, id), asking);
  return asking;
}

/** 有了结果。先到的算数：停了以后才答完、超时以后才报错的，都不再管 */
export function end(asking: Asking, how: Pick<AskView, "state"> & Partial<AskView>, reply: ChatTurn | null = null): void {
  if (!isAnswering(asking)) return;
  Object.assign(asking.view, how);
  asking.endedAt = Date.now();
  if (!reply) asking.line.abort();
  asking.tellReply(reply);
}

/** 答好了的不动它：已经在对话里了 */
function putAway(asking: Asking): void {
  if (asking.view.state === "答好了") return;
  end(asking, { state: "没答成", error: "已经停下了。", canRetry: true });
  asking.hidden = true;
}

/** 停下正在答的，或者收起没答成的。停下的是一句正在答的，就返回它是在哪间屋子问的 */
export function stopAsk(visitor: string, id: string): string | null {
  // 停比登记先到：先占住这个编号，登记晚到了也不再答
  const asking = find(visitor, id) ?? begin(visitor, { id, projectId: "", question: "" });
  const wasAnswering = isAnswering(asking) && asking.view.question !== "";
  putAway(asking);
  return wasAnswering ? asking.room : null;
}

/** 恢复示例时，这间屋子里的都停掉，清空以后不能再冒出来 */
export function stopRoom(room: string): void {
  for (const asking of all().values()) if (asking.room === room) putAway(asking);
}

/** 这个人有几句正在答 */
export const answeringBy = (visitor: string): number => [...all().values()].filter(asking => isAnswering(asking) && ownerOf(asking.room) === ownerOf(visitor)).length;

/** 页面上要显示的那一句：正在答的，或者没答成、她还没处理的 */
export function askingIn(room: string, projectId: string): AskView | null {
  dropOld();
  const isShown = ({ view, hidden, ...asking }: Asking) => asking.room === room && view.projectId === projectId && !hidden && view.state !== "答好了";
  return [...all().values()].find(isShown)?.view ?? null;
}
