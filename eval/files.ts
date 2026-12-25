// 几个测试命令共用的：报告放哪里，没填 Key 时怎么说。
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { beijing } from "../src/store/time";

/** 要告诉用户怎么办的错，只打印这句话，不打印一堆英文 */
export class Stop extends Error {}

export const noKey = (withoutKey: string) => `还没填 DeepSeek 的 Key，跑不了真实模型。
怎么填：把 .env.example 复制成 .env.local，在 DEEPSEEK_API_KEY= 后面填上 Key，保存后再跑一次。
只想看看流程通不通，不用 Key：${withoutKey}`;

/** 假模型的结果没有意义，放进不提交的目录，免得和真的混在一起 */
export const resultsDir = (fake: boolean) => (fake ? ".data/eval" : "eval/results");

/** 每次运行都留着，不覆盖以前的 */
export function newFile(dir: string, name: string): string {
  mkdirSync(dir, { recursive: true });
  const time = beijing().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
  for (let i = 1; ; i++) {
    const path = join(dir, `${time}-${name}${i > 1 ? `-${i}` : ""}`);
    if (!existsSync(`${path}.json`) && !existsSync(`${path}.md`)) return path;
  }
}
