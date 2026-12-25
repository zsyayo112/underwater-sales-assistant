// 把标准答案排成给人看的清单：npm run eval:doc
import { readFileSync, writeFileSync } from "node:fs";
import type { AnswerItem } from "./scene";

const INTRO = {
  "scene-b": { title: "场景 B（桥梁）的标准答案", file: "docs/answers.md", how: "助手整理完，要和这份清单对得上。打分就按它来，所以请先看一遍：哪条你觉得不对，直接说编号。" },
  "scene-a": { title: "场景 A（高校）的标准答案", file: "docs/answers-a.md", how: "这一场不拿来调试，只在最后放进去跑，看助手换个客户还灵不灵。答案是在助手第一次跑它之前写好的。" },
  "scene-c": { title: "场景 C（水库）的标准答案", file: "docs/answers-c.md", how: "这一场不拿来调试，只在最后放进去跑，看助手换个客户还灵不灵。答案是在助手第一次跑它之前写好的。" },
};

for (const name of Object.keys(INTRO) as (keyof typeof INTRO)[]) {
  const { items } = JSON.parse(readFileSync(`eval/answers/${name}.json`, "utf8")) as { items: AnswerItem[] };
  const { materials } = JSON.parse(readFileSync(`data/${name}/scene.json`, "utf8")) as { materials: { id: string; title: string }[] };
  const from = Object.fromEntries(materials.map(m => [m.id, m.title]));
  const { title, file, how } = INTRO[name];

  const out = [
    `# ${title}`, "", how, "",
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
  writeFileSync(file, `${out.join("\n")}\n`);
  console.log(`${file}：${items.length} 条`);
}
