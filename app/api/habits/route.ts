import { assistant } from "@/src/server/assistant";
import { route } from "@/src/server/http";
import { AddHabit } from "@/src/shared/api";

export const POST = route(async ({ visitor, body }) => assistant().store.addHabit(visitor, await body(AddHabit)));
