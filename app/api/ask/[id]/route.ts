import { seeAsk } from "@/src/server/ask";
import { stopAsk } from "@/src/server/asking";
import { assistant } from "@/src/server/assistant";
import { route } from "@/src/server/http";
import { AskAction } from "@/src/shared/api";

export const GET = route<{ id: string }>(({ visitor, params }) => seeAsk(visitor, params.id));

export const POST = route<{ id: string }>(async ({ visitor, params, body }) => {
  await body(AskAction);
  // 她自己点停的也算一次：模型已经问出去了，钱照花。不算的话，问了就停、停了再问，次数就拦不住人
  const room = stopAsk(visitor, params.id);
  if (room) assistant().store.takeQuota(room, "提问");
});
