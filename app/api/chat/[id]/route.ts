import { assistant } from "@/src/server/assistant";
import { route } from "@/src/server/http";
import { EditChatTurn } from "@/src/shared/api";

export const POST = route<{ id: string }>(async ({ visitor, params, body }) => assistant().store.editChatTurn(visitor, params.id, await body(EditChatTurn)));
