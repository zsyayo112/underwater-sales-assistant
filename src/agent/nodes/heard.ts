// 录音听错的名字。录音是机器听写的，地名、单位名常写成读音一样的别的字；别的材料里有人打字写过对的。
// 说法里换成对的，原话一个字都不动。换的是读出来的结果，所以录音不用重读。
import type { Material } from "../../shared/types";
import { HEARD } from "../prompts";
import { askJson, type Run } from "../run";
import { unique } from "../text";
import type { ReadAnswer } from "./read";

/** 一条读到的说法，和它来自哪份材料 */
export interface Told {
  material: Material;
  raw: Pick<ReadAnswer["facts"][number], "subject" | "statement">;
}

const MOST_LINES = 150;
const isHeard = (m: Material) => m.kind === "recording";

/** 差在这些字上的，是两样东西，不是听错："东段"和"西段"、"一号"和"二号" */
const REAL_DIFFERENCE = /[东南西北上下左右前后内外大小新旧老一二三四五六七八九十百千万两半甲乙丙丁\da-z]/i;

/** 一样长，最多一半的字不一样，差的又不是方位、数字 */
function mayBeSame(heard: string, written: string): boolean {
  const different = [...heard].map((c, i) => `${c}${written[i] ?? ""}`).filter(([a, b]) => a !== b);
  return heard.length === written.length && different.length > 0 && different.length <= heard.length / 2 && !different.some(two => REAL_DIFFERENCE.test(two));
}

/** 返回一个把听错的名字换成对的写法的函数。模型只负责提，换不换由代码定：对的写法要有人打字写过，错的写法不能有人打字写过 */
export async function fixHeard(run: Run, told: Told[]): Promise<(text: string) => string> {
  const list = (some: Told[]) => unique(some.map(t => `- ${t.raw.subject}：${t.raw.statement}`)).slice(-MOST_LINES);
  const heard = list(told.filter(t => isHeard(t.material)));
  const written = list(told.filter(t => !isHeard(t.material)));
  if (!heard.length || !written.length) return text => text;

  const { names } = await askJson(run, HEARD, `# 录音里整理出来的\n${heard.join("\n")}\n\n# 打字写的\n${written.join("\n")}`);
  const typed = unique(told.filter(t => !isHeard(t.material)).map(t => t.material)).map(m => `${m.title}\n${m.text}`).join("\n");
  const wrong = names.filter(n => mayBeSame(n.heard, n.written) && typed.includes(n.written) && !typed.includes(n.heard));
  for (const n of wrong) run.note("分项目", `录音里写的“${n.heard}”，看别的材料应该是“${n.written}”，整理时用对的写法，原话没有动`);
  return text => wrong.reduce((t, n) => t.replaceAll(n.heard, n.written), text);
}
