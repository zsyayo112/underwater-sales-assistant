import { assistant } from "@/src/server/assistant";
import { Refusal } from "@/src/server/errors";
import { route } from "@/src/server/http";
import { mustHaveProject } from "@/src/server/projects";
import { AddMaterial } from "@/src/shared/api";

const MOST = 2_000;

export const POST = route(async ({ visitor, body }) => {
  const { store } = assistant();
  const input = await body(AddMaterial);
  if (input.projectId) mustHaveProject(visitor, input.projectId);
  if (store.materials(visitor, { includeRemoved: true }).length >= MOST) throw new Refusal("bad_input", "最多放 2,000 份材料。");
  return store.addMaterial(visitor, { ...input, origin: "user" });
});
