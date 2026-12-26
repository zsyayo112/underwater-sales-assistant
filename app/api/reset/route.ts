import { stopRoom } from "@/src/server/asking";
import { assistant } from "@/src/server/assistant";
import { route } from "@/src/server/http";
import { stopPressing } from "@/src/server/press";

export const POST = route(({ visitor }) => {
  assistant().store.resetVisitor(visitor);
  // 正在答的、正在压摘要的一起停掉，不然它们做完又把清空以前的存回来
  stopRoom(visitor);
  stopPressing(visitor);
});
