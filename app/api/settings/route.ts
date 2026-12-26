import { assistant } from "@/src/server/assistant";
import { Refusal } from "@/src/server/errors";
import { route } from "@/src/server/http";
import { EditSettings } from "@/src/shared/api";

export const POST = route(async ({ visitor, projectId, body }) => {
  const patch = await body(EditSettings);
  if (patch.now && Number.isNaN(Date.parse(patch.now))) throw new Refusal("bad_input", "这个时间认不出来，再选一次。");
  const { now, pretendPrimaryDown } = assistant().store.saveSettings(visitor, patch, projectId);
  return { now, nowIsSet: now !== null, pretendPrimaryDown };
});
