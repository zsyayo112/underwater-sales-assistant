import { imageToText } from "@/src/agent/answer";
import { assistant } from "@/src/server/assistant";
import { Refusal } from "@/src/server/errors";
import { fileToText } from "@/src/server/files";
import { route } from "@/src/server/http";

export const POST = route(async ({ visitor, form }) => {
  const file = (await form()).get("file");
  if (!(file instanceof File)) throw new Refusal("bad_input", "没有收到文件，再选一次。");
  const { store, gate } = assistant();
  return fileToText(file, image => {
    const quota = store.takeQuota(visitor, "提问"); // 认图片要用模型，和提问算在一起
    if (!quota.ok) throw new Refusal("too_many", quota.message!);
    return imageToText(image, gate, { visitorId: visitor, pretendPrimaryDown: false });
  });
});
