// 列好的待办，再对照记录看一眼：要去问的，是不是早就有答案了；要发的，是不是还得等别人给东西。
// 列的时候要同时顾着几十条记录，这两样最容易看漏。所以换个便宜的小模型，一条一条单独看。
import type { Todo } from "../../shared/types";
import { RECHECK, RECHECK_ASKS } from "../prompts";
import { allOf, askJson, type Run } from "../run";
import { unique } from "../text";
import type { Toolbox } from "../tools";

/** 看出来的毛病 */
export interface Look {
  kind: keyof typeof RECHECK_ASKS;
  /** 凭哪几条记录，写的是编号 */
  labels: string[];
  /** 现在是什么情况，一句话 */
  now: string;
  /** 缺的东西该跟谁要、问谁 */
  whom: string[];
}

interface Listed {
  action: string;
  to: string | null;
  title: string;
  why: string;
  state: Todo["state"];
  write: { about: string }[];
}

const MOST_LOOKS = 20;

function kindOf({ state, action }: Listed): Look["kind"] | null {
  if (state !== "要做") return null;
  if (action === "询问" || action === "确认") return "问";
  return action === "发送" || action === "报价" ? "发" : null;
}

const describe = (t: Listed) => [`${t.action}${t.to ? `，对${t.to}` : ""}：${t.title}`, ...unique(t.write.map(w => w.about)), t.why].filter(Boolean).join("\n");

/** known 是列待办时用的那些记录，带编号。只返回有毛病的 */
export async function lookAgain<T extends Listed>(run: Run, todos: T[], known: string, box: Toolbox): Promise<Map<T, Look>> {
  const look = async (t: T): Promise<[T, Look][]> => {
    const kind = kindOf(t)!;
    const { because, reason, whom, yes } = await askJson(run, RECHECK, `# 记录\n${known}\n\n# 这一条\n${describe(t)}\n\n# 要回答的\n${RECHECK_ASKS[kind]}`);
    // 编号对不上的，等于没有凭据
    const labels = because.filter(label => box.factsOf([label]).length);
    return yes && labels.length ? [[t, { kind, labels, now: reason.replace(/[。\s]+$/, ""), whom: whom.filter(Boolean) }]] : [];
  };
  const [first, ...rest] = todos.filter(kindOf).slice(0, MOST_LOOKS);
  if (!first) return new Map();
  // 记录都一样，先问完一条，后面的就只付缓存价
  const found = await look(first);
  return new Map([...found, ...(await allOf(rest, look)).flat()]);
}
