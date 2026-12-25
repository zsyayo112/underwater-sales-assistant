import { assistant } from "@/src/server/assistant";
import { route } from "@/src/server/http";
import { mustHaveProject } from "@/src/server/projects";
import { EditMaterial } from "@/src/shared/api";

export const PATCH = route<{ id: string }>(async ({ visitor, params: { id }, body }) => {
  const { store } = assistant();
  const { version, patch: { removed, ...patch } } = await body(EditMaterial);
  if (patch.projectId) mustHaveProject(visitor, patch.projectId);
  const edited = Object.keys(patch).length ? store.editMaterial(visitor, id, version, patch) : null;
  return removed === undefined && edited ? edited : store.setMaterialRemoved(visitor, id, removed ?? false);
});
