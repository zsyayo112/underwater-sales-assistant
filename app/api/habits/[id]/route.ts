import { assistant } from "@/src/server/assistant";
import { route } from "@/src/server/http";
import { EditHabit } from "@/src/shared/api";

export const PATCH = route<{ id: string }>(async ({ visitor, params, body }) => assistant().store.setHabitRemoved(visitor, params.id, (await body(EditHabit)).removed));
