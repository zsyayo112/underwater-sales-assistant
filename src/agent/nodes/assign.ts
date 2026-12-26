// 分项目：没归类的材料属于哪个项目；夹在别的材料里的话，说的又是哪个项目。
import { showTime } from "../dates";
import { isDown } from "../errors";
import { ASSIGN, PLACE } from "../prompts";
import { askJson, type Run, together } from "../run";

const BRIEF_LENGTH = 300;
const LONGEST = 3000;

/** 每个项目一句简介。只用项目卡，所以平时加材料不会让它变，也就不用重新问 */
function briefs(run: Run): string {
  return run.input.projects.map(p => {
    const card = run.materials.find(m => m.projectId === p.id && m.kind === "card")?.text ?? "";
    return `- 编号 ${p.id}：${p.name}${p.code ? `（${p.code}）` : ""}${card ? `。项目卡：${card.replace(/\s+/g, " ").slice(0, BRIEF_LENGTH)}` : ""}`;
  }).join("\n");
}

const known = (run: Run, id: string | null) => (run.input.projects.some(p => p.id === id) ? id : null);

export interface Assigned {
  assigned: { materialId: string; projectId: string }[];
  failed: { materialId: string; reason: string }[];
}

/** 只管还没归类的。使用者已经放进某个项目的，听她的 */
export async function assignMaterials(run: Run): Promise<Assigned> {
  const loose = run.materials.filter(m => m.projectId === null && m.text.trim());
  run.begin("分项目", loose.length);
  const answers = await together(loose, async m => {
    const user = `# 项目\n${briefs(run)}\n\n# 材料\n标题：${m.title}\n时间：${showTime(m.time)}\n谁发的：${m.by ?? "没写"}\n内容：\n${m.text.slice(0, LONGEST)}`;
    const { projectId } = await askJson(run, ASSIGN, user);
    run.tick("分项目");
    return known(run, projectId);
  });

  const result: Assigned = { assigned: [], failed: [] };
  answers.forEach((answer, i) => {
    const materialId = loose[i]!.id;
    if (answer instanceof Error) {
      if (!isDown(answer)) throw answer;
      result.failed.push({ materialId, reason: `没分出来是哪个项目的：${answer.message}` });
    }
    // 哪个都不像就不写。硬塞给现在这个项目，会把别家的事混进来
    else if (answer) result.assigned.push({ materialId, projectId: answer });
  });
  return result;
}

/** 一份材料里夹带的几句话，各说的是哪个项目。对不上的是 null */
export async function placeRemarks(run: Run, remarks: { other: string; statement: string }[]): Promise<(string | null)[]> {
  const list = remarks.map((r, i) => `${i + 1}. 原话里的叫法：${r.other}；内容：${r.statement}`).join("\n");
  const { items } = await askJson(run, PLACE, `# 项目\n${briefs(run)}\n\n# 夹带的话\n${list}`);
  return remarks.map((_, i) => known(run, items.find(x => x.no === i + 1)?.projectId ?? null));
}
