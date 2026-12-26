// 出错时怎么告诉页面。写给林可看的话在这里，技术细节只进服务器日志。
import type { ApiError } from "../shared/api";
import type { ConflictError } from "../shared/contracts";

/** 主动拒绝：message 直接给林可看 */
export class Refusal extends Error {
  override name = "Refusal";
  constructor(readonly code: ApiError["code"], message: string) {
    super(message);
  }
}

/** 按名字认，不用 instanceof：打包以后同一个类可能有两份 */
export const isA = (error: unknown, name: string): boolean => (error as Error | undefined)?.name === name;

const STATUS: Record<ApiError["code"], number> = { bad_input: 400, not_found: 404, conflict: 409, too_many: 429, server: 500, models_down: 503 };

export function explain(error: unknown): { status: number; body: ApiError } {
  const answer = (code: ApiError["code"], message: string, more: Partial<ApiError> = {}) => ({ status: STATUS[code], body: { code, message, ...more } });
  if (isA(error, "Refusal")) return answer((error as Refusal).code, (error as Refusal).message);
  if (isA(error, "ConflictError")) return answer("conflict", "这份材料刚在别处改过。", { current: (error as ConflictError).current });
  if (isA(error, "NotFoundError")) return answer("not_found", "找不到这条内容，可能已经清空了。刷新一下再看。");
  if (isA(error, "ModelsDownError")) return answer("models_down", (error as Error).message);
  console.error(error);
  return answer("server", "服务器出了点问题，过一会儿再试。");
}
