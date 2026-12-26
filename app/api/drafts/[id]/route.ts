import { assistant } from "@/src/server/assistant";
import { route } from "@/src/server/http";
import { EditDraft } from "@/src/shared/api";

export const POST = route<{ id: string }>(async ({ visitor, params, body }) => assistant().store.editDraft(visitor, params.id, await body(EditDraft)));
