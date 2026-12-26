// 把流程画成 mermaid 图，写文档时直接贴进去。图是从真正运行的那张流程里导出来的，不会和代码对不上。
//   npx tsx src/agent/draw.ts
import { buildGraph } from "./graph";
import type { Run } from "./run";
import { unique } from "./text";

/** 图里的步骤用英文编号，因为 mermaid 会把中文编号都变成下划线；给人看的名字在这里换 */
const NAMES: Record<string, string> = {
  __start__: "开始",
  assign: "分项目",
  speakers: "认人，再切成小段",
  read: "读一批小段（最多分 20 路同时读）",
  collect: "核对原话、谁说的、能告诉谁",
  merge: "合并同一类说法（最多分 20 路同时做）",
  crossCheck: "通看一遍，挑出来的再单独核对",
  todos: "列待办（材料放不下时才查资料）",
  write___start__: "每份内容各写各的",
  write_draft: "写稿（只查得到收件人能看的）",
  write_check: "检查：先用代码，再请模型挑错",
  write_finish: "收尾：拿掉漏出去的，写明哪里要再看",
  compare: "比变化",
  __end__: "结束",
};

export async function drawGraph(): Promise<string> {
  // 只画图，不真跑，所以给一个空的就行
  const graph = await buildGraph({ input: { projectId: "" } } as Run).getGraphAsync({ xray: true });
  const [first, ...lines] = graph.drawMermaid({ withStyles: false }).trim().split("\n");
  const ids = unique(lines.join("\n").match(/\w+(?=;| -)/g) ?? []);
  const labels = ids.map(id => `\t${id}["${NAMES[id] ?? id}"];`);
  return [first, ...labels, ...lines.map(l => l.replace("subgraph write", 'subgraph write["一份稿子，最多写 3 遍"]'))].join("\n");
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("src/agent/draw.ts")) console.log(await drawGraph());
