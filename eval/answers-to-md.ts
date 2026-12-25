// 把标准答案排成给人看的清单：npx tsx eval/answers-to-md.ts
import { readFileSync, writeFileSync } from "node:fs";

type Item = { id: string; kind: string; weight: number; title: string; answer: string; right: string; wrong: string; evidence: { materialId: string; text: string }[]; forbidden?: string[] };
const { items } = JSON.parse(readFileSync("eval/answers/scene-b.json", "utf8")) as { items: Item[] };
const { materials } = JSON.parse(readFileSync("data/scene-b/scene.json", "utf8")) as { materials: { id: string; title: string }[] };
const from = Object.fromEntries(materials.map(m => [m.id, m.title]));

const out = [
  "# 场景 B 的标准答案",
  "",
  "助手整理完，要和这份清单对得上。打分就按它来，所以请先看一遍：哪条你觉得不对，直接说编号。",
  "",
  `一共 ${items.length} 条，满分 ${items.reduce((n, i) => n + i.weight, 0)} 分。每条都有原话做依据，原话由 \`tests/data.test.ts\` 逐字核对。`,
];
for (const kind of [...new Set(items.map(i => i.kind))]) {
  out.push("", `## ${kind}`);
  for (const i of items.filter(i => i.kind === kind)) {
    out.push("", `### ${i.id} ${i.title}（${i.weight} 分）`, "", i.answer, "", `- 算对：${i.right}`, `- 算错：${i.wrong}`);
    if (i.forbidden) out.push(`- 不能出现：${i.forbidden.join("；")}`);
    out.push(`- 依据：${i.evidence.map(e => `「${e.text.replace(/\n/g, " ")}」（${from[e.materialId]}）`).join("；")}`);
  }
}
writeFileSync("docs/answers.md", out.join("\n") + "\n");
console.log(`docs/answers.md：${items.length} 条`);
