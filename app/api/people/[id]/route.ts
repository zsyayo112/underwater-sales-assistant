import { assistant } from "@/src/server/assistant";
import { route } from "@/src/server/http";
import { EditPerson } from "@/src/shared/api";

export const POST = route<{ id: string }>(async ({ visitor, params, body }) => assistant().store.editPerson(visitor, params.id, await body(EditPerson)));
