import { assistant } from "@/src/server/assistant";
import { route } from "@/src/server/http";

export const POST = route(({ visitor }) => assistant().store.resetVisitor(visitor));
