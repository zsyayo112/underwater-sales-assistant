// 他有哪些项目，和删项目
import type { Project } from "../shared/types";
import { askingIn, stopAsk } from "./asking";
import { assistant } from "./assistant";
import { Refusal } from "./errors";
import { stopPressing } from "./press";

const notFound = () => new Refusal("not_found", "找不到这个项目，刷新一下再看。");

/** 项目编号是从浏览器传来的，用之前先确认这个访客真有这个项目 */
export function mustHaveProject(visitor: string, projectId: string): string {
  if (assistant().store.projects(visitor).some(project => project.id === projectId)) return projectId;
  throw notFound();
}

/** 删掉他自己建的项目，返回接下来该打开的：和它放在一起的那场示例。开着哪个项目都能删，所以要找它在哪间屋子 */
export function removeProject(visitor: string, projectId: string): Project {
  const { store } = assistant();
  const room = store.everyProject(visitor).find(({ project }) => project.id === projectId)?.room;
  if (!room) throw notFound();
  if (!store.removeProject(room, projectId)) throw new Refusal("bad_input", "示例项目不能删。");
  // 正在答的、正在压摘要的一起停掉，不然它们做完又把删掉的存回来
  const asking = askingIn(room, projectId);
  if (asking) stopAsk(room, asking.id);
  stopPressing(room);
  return store.projects(room)[0]!;
}
