import { startAsk } from "@/src/server/ask";
import { route } from "@/src/server/http";
import { Ask } from "@/src/shared/api";

export const POST = route(async ({ visitor, body }) => startAsk(visitor, await body(Ask)));
