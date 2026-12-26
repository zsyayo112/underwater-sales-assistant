// 新访客一打开就能看到的示例：三场拜访的材料，和 data/prerun 里预先跑好的结果。
//
// 三场各有各的"现在"，也互不相干，所以一场单独放一份，像三间屋子：
// 望桐桥直接放在访客名下，另外两场放在"访客编号/scene-a"这样的名下。资料库、排队、流程都把它当成另一个访客，不用知道有几场。
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PipelineResult } from "../shared/contracts";
import type { Material, Project } from "../shared/types";
import { saveKnowledge } from "./knowledge";
import type { Items } from "./items";
import { beijing } from "./time";

/** 第一场是一打开就看到的，点项目名能换到另外两场 */
export const SAMPLES = ["scene-b", "scene-a", "scene-c"] as const;

/** 一个访客的三间屋子，顺序和 SAMPLES 一样 */
export const roomsOf = (visitor: string): string[] => SAMPLES.map((sample, i) => (i ? `${visitor}/${sample}` : visitor));
/** 屋子是谁的 */
export const ownerOf = (room: string): string => room.split("/")[0]!;
const sampleOf = (room: string): string => room.split("/")[1] ?? SAMPLES[0];

interface Scene {
  project: Project;
  /** 故事里的"现在" */
  now: string;
  materials: (Pick<Material, "id" | "kind" | "title" | "time" | "by"> & { file: string })[];
}

/** 就是一份 PipelineResult，可以多带一个 at，写什么时候跑的 */
type Prerun = PipelineResult & { at?: string };

const sceneIn = (dataDir: string, sample: string) => JSON.parse(readFileSync(join(dataDir, sample, "scene.json"), "utf8")) as Scene;

/** 这间屋子放的是哪个示例项目。没打开过的屋子还是空的，也能先报出名字 */
export const sampleProject = (room: string, dataDir: string): Project => sceneIn(dataDir, sampleOf(room)).project;

export function fillSample(items: Items, visitor: string, dataDir: string): void {
  const read = (...path: string[]) => readFileSync(join(dataDir, ...path), "utf8");
  const sample = sampleOf(visitor);
  const { project, now, materials } = sceneIn(dataDir, sample);
  items.save(visitor, "settings", { id: "settings", now, pretendPrimaryDown: false });
  items.save(visitor, "project", project);
  for (const { file, ...about } of materials)
    items.save(visitor, "material", { ...about, projectId: project.id, text: read(sample, file), origin: "given", removed: false, version: 1, addedAt: beijing() });

  if (!existsSync(join(dataDir, "prerun", `${sample}.json`))) return;
  const { at, ...result } = JSON.parse(read("prerun", `${sample}.json`)) as Prerun;
  saveKnowledge(items, visitor, project.id, result, { isSample: true, lastRunAt: at ?? null, basis: items.basis(visitor) });
}
