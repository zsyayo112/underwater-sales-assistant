import { randomUUID } from "node:crypto";
import { assistant } from "@/src/server/assistant";
import { Refusal } from "@/src/server/errors";
import { route } from "@/src/server/http";
import { AddProject } from "@/src/shared/api";

const MOST = 20;

export const POST = route(async ({ visitor, body }) => {
  const { store } = assistant();
  const project = { id: randomUUID(), ...(await body(AddProject)) };
  if (store.projects(visitor).length >= MOST) throw new Refusal("bad_input", `最多建 ${MOST} 个项目。`);
  store.addProject(visitor, project);
  return project;
});
