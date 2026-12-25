import { assistant } from "@/src/server/assistant";
import { route } from "@/src/server/http";
import { EditFact } from "@/src/shared/api";

export const PATCH = route<{ id: string }>(async ({ visitor, params, body }) => assistant().store.editFact(visitor, params.id, await body(EditFact)));
