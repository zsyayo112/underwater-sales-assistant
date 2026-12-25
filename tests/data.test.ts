import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

type Scene = { project: { id: string }; now: string; materials: { id: string; time: string | null; file: string }[] };
const read = (p: string) => readFileSync(p, "utf8");
const scenes = readdirSync("data").filter(d => existsSync(`data/${d}/scene.json`));

describe.each(scenes)("%s 的材料", folder => {
  const scene = JSON.parse(read(`data/${folder}/scene.json`)) as Scene;
  test("目录里列的文件都在，编号不重复，时间都能读懂", () => {
    expect(new Set(scene.materials.map(m => m.id)).size).toBe(scene.materials.length);
    for (const m of scene.materials) {
      expect(read(`data/${folder}/${m.file}`).trim().length).toBeGreaterThan(0);
      if (m.time) expect(Number.isNaN(Date.parse(m.time))).toBe(false);
    }
    expect(scene.now.endsWith("+08:00")).toBe(true);
  });
});

describe.each(readdirSync("eval/answers").filter(f => f.endsWith(".json")))("标准答案 %s", file => {
  const { scene, items } = JSON.parse(read(`eval/answers/${file}`)) as { scene: string; items: { id: string; evidence: { materialId: string; text: string }[] }[] };
  const { materials } = JSON.parse(read(`data/${scene}/scene.json`)) as Scene;
  const text = Object.fromEntries(materials.map(m => [m.id, read(`data/${scene}/${m.file}`)]));
  test.each(items)("$id 的每句原话都能在材料里一字不差地找到", ({ evidence }) => {
    expect(evidence.length).toBeGreaterThan(0);
    for (const q of evidence) expect(text[q.materialId], q.materialId).toContain(q.text);
  });
});
