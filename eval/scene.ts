// 把 data/ 里的一个场景读成一次整理要用的输入，连同它的标准答案。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import type { PipelineInput } from "../src/shared/contracts";
import type { Material, MaterialKind, Project, Quote } from "../src/shared/types";
import { loadAdded, type Added } from "./added";

export interface AnswerItem {
  id: string;
  kind: string;
  weight: number;
  title: string;
  answer: string;
  /** 怎样算对 */
  right: string;
  /** 怎样算错 */
  wrong: string;
  evidence: Quote[];
  /** 写给别人的内容里，出现一样就是硬伤 */
  forbidden?: string[];
  /** 没出现错的就算对。这种条目抄不出依据，判卷的模型说对就算对 */
  absent?: boolean;
}

export interface Scene {
  name: string;
  input: PipelineInput;
  /** 还没写标准答案的场景是空的，只跑不打分 */
  items: AnswerItem[];
  /** 另外加进来的新消息和干扰，见 added.ts */
  added: Added[];
}

export interface SceneOptions {
  /** 加哪几份模拟材料，例如 ["u1", "n25"] */
  add?: string[];
  /** 指定"现在"。不写就用场景自己的；加进来的材料更晚时，用最晚那份的时间，免得出现"还没发生的消息" */
  now?: string;
  /** 只用备用模型 */
  backupOnly?: boolean;
}

interface SceneFile {
  project: Project;
  now: string;
  materials: { id: string; kind: MaterialKind; title: string; time: string | null; by: string | null; file: string }[];
}

const read = (path: string) => readFileSync(path, "utf8");
const sceneFile = (name: string) => JSON.parse(read(`data/${name}/scene.json`)) as SceneFile;
const latest = (times: string[]) => times.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));

/** 干扰里有几份说的是别的场景的项目。那个项目不在列表里，助手就没法分对 */
function otherProjects(added: Added[], mine: Project): Project[] {
  const wanted = new Set(added.map(a => a.projectId).filter(id => id && id !== mine.id));
  if (!wanted.size) return [];
  const scenes = readdirSync("data").filter(d => existsSync(`data/${d}/scene.json`));
  return scenes.map(d => sceneFile(d).project).filter(p => wanted.has(p.id));
}

export function loadScene(name: string, { add = [], now, backupOnly = false }: SceneOptions = {}): Scene {
  if (!existsSync(`data/${name}/scene.json`)) throw new Error(`没有 ${name} 这个场景（找不到 data/${name}/scene.json）`);
  if (now && Number.isNaN(Date.parse(now))) throw new Error(`"现在"写得不对：${now}。要写成 2026-12-21T09:30:00+08:00 这样`);
  const scene = sceneFile(name);
  const added = loadAdded(name, scene.project.id, add);
  const answers = `eval/answers/${name}.json`;
  const given = scene.materials.map(({ file, ...m }): Material => ({
    ...m, projectId: scene.project.id, text: read(`data/${name}/${file}`), origin: "given", removed: false, version: 1, addedAt: scene.now,
  }));
  return {
    name,
    added,
    items: existsSync(answers) ? (JSON.parse(read(answers)) as { items: AnswerItem[] }).items : [],
    input: {
      runId: `eval-${name}`,
      visitorId: "eval",
      projectId: scene.project.id,
      now: now ?? latest([scene.now, ...added.flatMap(a => a.material.time ?? [])]),
      projects: [scene.project, ...otherProjects(added, scene.project)],
      materials: [...given, ...added.map(a => a.material)],
      product: read("data/product.txt"),
      previous: { facts: [], todos: [], drafts: [] },
      people: [],
      habits: [],
      pretendPrimaryDown: backupOnly,
    },
  };
}
