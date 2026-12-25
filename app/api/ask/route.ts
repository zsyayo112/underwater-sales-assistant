import { ask } from "@/src/server/ask";
import { route } from "@/src/server/http";
import { mustHaveProject } from "@/src/server/projects";
import { Ask } from "@/src/shared/api";

export const POST = route(async ({ visitor, body }) => {
  const input = await body(Ask);
  mustHaveProject(visitor, input.projectId);
  return ask(visitor, input);
});
