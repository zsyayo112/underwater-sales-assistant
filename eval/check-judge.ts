// 考一考判卷的模型：手写的样本知道对错，请它各判一遍，看它判错几份。
// 换了判卷的说明或者换了模型，都要重新考一次：npm run eval -- --check-judge
import { needsReading } from "./checks-scene-b";
import { changed } from "./samples/good";
import { OTHER_WORDS } from "./samples/other-words";
import { UNSEEN_RIGHT, UNSEEN_WRONG } from "./samples/unseen";
import { WRONG } from "./samples/wrong";
import type { Scene } from "./scene";
import { scoreResult, type Judge, type JudgedBy } from "./score";

type Outcome = "判对" | "判错" | "没判成";

/** 这些样本里，代码敢下结论的都判对了，所以两边说法不一就是模型判错；代码拿不准的，直接看模型的结论 */
function outcomeOf(by: JudgedBy, passed: boolean, isRight: boolean): Outcome {
  if (by === "代码和模型") return "判对";
  if (by === "说法不一") return "判错";
  if (by === "模型") return passed === isRight ? "判对" : "判错";
  return "没判成";
}

/** 返回一份能贴进文档的说明 */
export async function checkJudge(scene: Scene, judge: Judge): Promise<string> {
  const samples = [
    ...[...OTHER_WORDS, ...UNSEEN_RIGHT].map(s => ({ ...s, truth: "对的" })),
    ...[...WRONG, ...UNSEEN_WRONG].map(s => ({ ...s, truth: "错的" })),
  ].filter(s => needsReading.has(s.id));

  const judged = await Promise.all(samples.map(async s => {
    // 只问样本改动的那一条，别的条目不花钱
    const only = { ...scene, items: scene.items.filter(i => i.id === s.id) };
    const { by, got, why } = (await scoreResult(changed(s.change), only, judge)).items[0]!;
    return { ...s, outcome: outcomeOf(by, got > 0, s.truth === "对的"), why };
  }));

  const count = (truth: string, outcome?: Outcome) => judged.filter(j => j.truth === truth && (!outcome || j.outcome === outcome)).length;
  const line = (text: string) => text.replaceAll("|", "｜").replace(/\s+/g, " ").slice(0, 200);
  return [
    "# 判卷的模型自己准不准",
    "",
    "| 样本本来是 | 一共 | 它判错了 | 没判成 |",
    "|---|---|---|---|",
    ...["对的", "错的"].map(t => `| ${t} | ${count(t)} | ${count(t, "判错")} | ${count(t, "没判成")} |`),
    "",
    "把对的判成错的，会多扣分，要人看一眼才能改回来；把错的判成对的，代码又没抓到时，就漏了。",
    "",
    ...judged.filter(j => j.outcome !== "判对").map(j => `- ${j.id}，本来是${j.truth}，${j.outcome}：${line(j.how)}。${line(j.why)}`),
    "",
  ].join("\n");
}
