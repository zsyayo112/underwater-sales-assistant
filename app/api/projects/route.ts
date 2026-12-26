import { randomUUID } from "node:crypto";
import { assistant } from "@/src/server/assistant";
import { Refusal } from "@/src/server/errors";
import { route } from "@/src/server/http";
import { AddProject } from "@/src/shared/api";

const MOST = 20;

export const POST = route(async ({ visitor, body }) => {
  const { store } = assistant();
  const wanted = await body(AddProject);
  // 重名的在菜单里分不清，就打开已经有的那个
  const same = store.everyProject(visitor).find(({ project }) => project.name.trim() === wanted.name);
  if (same) return same.project;
  const project = { id: randomUUID(), ...wanted };
  if (store.projects(visitor).length >= MOST) throw new Refusal("bad_input", `最多建 ${MOST} 个项目。`);
  store.addProject(visitor, project);
  return project;
});
