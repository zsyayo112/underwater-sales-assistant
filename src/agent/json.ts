// 让模型按格式回答：告诉它格式，再检查它的回答。
import { z } from "zod";

/** 格式一共就十来种，每种只换算一次 */
const notes = new WeakMap<z.ZodType, string>();

/** DeepSeek 的 JSON 模式只保证是 JSON，不保证字段对，所以格式要写进提示词。它还要求提示词里出现 json 这个词 */
export function formatNote(schema: z.ZodType): string {
  const ready = notes.get(schema);
  if (ready) return ready;
  const { $schema: _, ...shape } = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  const note = `# 输出格式\n只输出一个 json 对象，前后不要写别的话，也不要用代码块。required 里的字段一个都不能少，没有内容就填 null 或空数组；不在 required 里的，没有内容就不用写。格式按这份 JSON Schema：\n${JSON.stringify(shape)}`;
  notes.set(schema, note);
  return note;
}

export type JsonReply<T> = { ok: true; value: T } | { ok: false; problem: string };

/** 有的模型会在 json 外面多写一句话或者包一层代码块，去掉再读 */
const outermost = (text: string) => text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);

export function readJson<T>(text: string, schema: z.ZodType<T>): JsonReply<T> {
  let raw: unknown;
  try {
    raw = JSON.parse(outermost(text));
  } catch (e) {
    return { ok: false, problem: `读不出 json：${(e as Error).message}` };
  }
  const checked = schema.safeParse(raw);
  return checked.success ? { ok: true, value: checked.data } : { ok: false, problem: z.prettifyError(checked.error) };
}
