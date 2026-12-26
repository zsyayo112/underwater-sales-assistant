// 认错误。按名字认，不用 instanceof：网页打包以后，同一个类可能有两份，用 instanceof 会认不出来。

const isA = (e: unknown, name: string) => (e as Error | undefined)?.name === name;

/** 使用者点了停止 */
export const isStopped = (e: unknown): boolean => isA(e, "StoppedError");
/** 主模型和备用模型都用不了 */
export const isDown = (e: unknown): boolean => isA(e, "ModelsDownError");

/** 模型用不了时，给使用者看的只有这三种话。带编号的原话写在运行过程的日志里 */
export const BUSY = "模型服务太忙或者连不上，过一会儿再点一次";
export const BAD_ANSWER = "模型没按要求回答，再点一次";
export const ASK_ADMIN = "模型的 Key 不对或者余额不足，这个要找管理的人";

/** 模型在，但说了几次都没按要求回答。这和"连不上"不一样：等一会儿也没用，有的步骤可以交给使用者自己来 */
export const isBadAnswer = (e: unknown): boolean => isDown(e) && (e as Error).message === BAD_ANSWER;
/** 工具用满了次数 */
export const isUsedUp = (e: unknown): boolean => isA(e, "ToolCallLimitExceededError");

/** 框架会把错误包上几层，外面那层还抄了里面的名字，所以从最里面往外找，找回真正的那个 */
export function realError(e: unknown): Error {
  const seen: Error[] = [];
  const open = (x: unknown) => {
    if (!(x instanceof Error) || seen.includes(x)) return;
    seen.push(x);
    open(x.cause);
    if (x instanceof AggregateError) x.errors.forEach(open);
  };
  open(e);
  return seen.findLast(isStopped) ?? seen.findLast(isDown) ?? seen.findLast(isUsedUp) ?? (e instanceof Error ? e : new Error(String(e)));
}

/** 几件事同时做，出了好几个错时先说哪个：停止最要紧，其次是模型用不了 */
export const worst = (errors: Error[]): Error | undefined => errors.find(isStopped) ?? errors.find(isDown) ?? errors[0];
