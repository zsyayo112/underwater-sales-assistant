import { assistant } from "./assistant";
import { Refusal } from "./errors";

/** 项目编号是从浏览器传来的，用之前先确认这个访客真有这个项目 */
export function mustHaveProject(visitor: string, projectId: string): string {
  if (assistant().store.projects(visitor).some(project => project.id === projectId)) return projectId;
  throw new Refusal("not_found", "找不到这个项目，刷新一下再看。");
}
