import { assistant } from "@/src/server/assistant";
import { route } from "@/src/server/http";
import { EditTodo } from "@/src/shared/api";

export const PATCH = route<{ id: string }>(async ({ visitor, params, body }) => assistant().store.editTodo(visitor, params.id, await body(EditTodo)));
