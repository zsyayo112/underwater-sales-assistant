import { assistant } from "@/src/server/assistant";
import { Refusal } from "@/src/server/errors";
import { route } from "@/src/server/http";
import { RunAction } from "@/src/shared/api";

export const GET = route<{ id: string }>(({ visitor, params }) => {
  const run = assistant().queue.get(visitor, params.id);
  if (!run) throw new Refusal("not_found", "这次整理已经找不到了，重新点一次。");
  return run;
});

export const POST = route<{ id: string }>(async ({ visitor, params, body }) => {
  const { action } = await body(RunAction);
  return assistant().queue[action](visitor, params.id);
});
