import { route } from "@/src/server/http";
import { removeProject } from "@/src/server/projects";
import { RemoveProject } from "@/src/shared/api";

export const POST = route<{ id: string }>(async ({ visitor, params, body }) => {
  await body(RemoveProject);
  return removeProject(visitor, params.id);
});
