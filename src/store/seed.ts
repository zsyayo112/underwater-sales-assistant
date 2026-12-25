// 新访客一打开就能看到的示例：data/scene-b 的材料，和 data/prerun 里预先跑好的结果。
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PipelineResult } from "../shared/contracts";
import type { Material, Project } from "../shared/types";
import { saveKnowledge } from "./knowledge";
import type { Items } from "./items";
import { beijing } from "./time";

const SCENE = "scene-b";

interface Scene {
  project: Project;
  /** 故事里的"现在" */
  now: string;
  materials: (Pick<Material, "id" | "kind" | "title" | "time" | "by"> & { file: string })[];
}

/** 就是一份 PipelineResult，可以多带一个 at，写什么时候跑的 */
type Prerun = PipelineResult & { at?: string };

export function fillSample(items: Items, visitor: string, dataDir: string): void {
  const read = (...path: string[]) => readFileSync(join(dataDir, ...path), "utf8");
  const { project, now, materials } = JSON.parse(read(SCENE, "scene.json")) as Scene;
  items.save(visitor, "settings", { id: "settings", now, pretendPrimaryDown: false });
  items.save(visitor, "project", project);
  for (const { file, ...about } of materials)
    items.save(visitor, "material", { ...about, projectId: project.id, text: read(SCENE, file), origin: "given", removed: false, version: 1, addedAt: beijing() });

  if (!existsSync(join(dataDir, "prerun", `${SCENE}.json`))) return;
  const { at, ...result } = JSON.parse(read("prerun", `${SCENE}.json`)) as Prerun;
  saveKnowledge(items, visitor, project.id, result, { isSample: true, lastRunAt: at ?? null, basis: items.basis(visitor) });
}
