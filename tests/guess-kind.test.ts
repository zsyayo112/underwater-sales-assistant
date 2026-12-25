// 加材料时不让林可挑类型，由代码猜。录音猜错了，"1号""说话人A"就没人去认，话会记到错的人头上，所以测得最细。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { guessKind } from "@/components/guess-kind";
import type { MaterialKind } from "@/src/shared/types";

const read = (path: string) => readFileSync(path, "utf8");

interface Sample {
  kind: MaterialKind;
  title: string;
  text: string;
}

/** 文字里看不出来的几种，都当便签 */
const KNOWN_BY_TEXT: MaterialKind[] = ["recording", "chat", "sheet"];
const expected = ({ kind }: Sample) => (KNOWN_BY_TEXT.includes(kind) ? kind : "note");

describe("题目给的三个场景，只看文字", () => {
  const scenes = ["a", "b", "c"].flatMap(scene => {
    const { materials } = JSON.parse(read(`data/scene-${scene}/scene.json`)) as { materials: (Omit<Sample, "text"> & { file: string })[] };
    return materials.map(({ file, ...material }): Sample & { scene: string } => ({ ...material, scene, text: read(`data/scene-${scene}/${file}`) }));
  });
  it.each(scenes)("$scene $title 是 $kind", sample => {
    expect(guessKind(sample.text)).toBe(expected(sample));
  });
});

describe("我们造的模拟材料，只看文字", () => {
  const updates = (JSON.parse(read("data/simulated/updates.json")) as { material: Sample }[]).map(one => one.material);
  const noise = (JSON.parse(read("data/simulated/noise.json")) as { material: Sample }[]).map(one => one.material);
  const second = (JSON.parse(read("data/simulated/second-project.json")) as { materials: Sample[] }).materials;
  // 一个人自言自语的语音备忘，没有编号也没有时间，和便签分不开。它本来就是林可一个人说的，当便签也不会认错人
  const samples = [...updates, ...noise, ...second].filter(sample => sample.title !== "语音备忘转写");
  it.each(samples)("$title 是 $kind", sample => {
    expect(guessKind(sample.text)).toBe(expected(sample));
  });
});

describe("录音转写，各家软件的写法", () => {
  it.each([
    ["方括号里的时间加编号", "[00:00] 1号　喂喂，听着吗\n[00:38] 2号　哎这儿呢"],
    ["方括号里的时间，没写是谁", "[00:12] 先看这一个\n[00:15] 行"],
    ["时间加说话人", "00:00:02 说话人1　放这儿？\n00:00:10 说话人2　你先插我的。"],
    ["说话人和时间单独一行", "说话人1 00:02\n放这儿？\n说话人2 00:10\n你先插我的。"],
    ["发言人用字母", "发言人A：行行，我在二楼\n发言人B：您好"],
    ["发言人和数字之间有空格", "发言人 1   00:05\n喂\n\n发言人 2   00:09\n在"],
    ["英文", "Speaker 1: hello\nSpeaker 2: hi"],
    ["只有编号", "1号　先拍这一个\n2号　行\n1号　周一给我"],
    ["编号后面是冒号", "1号：在吗\n2号：在"],
    ["只截了中间一段，没有 1 号", "2号　先拍这一个\n3号　行\n2号　周一给我"],
    ["名字已经认好了", "周明远 00:02\n先做东段\n\n孔工 00:31\n好"],
    ["会议软件：名字后面括号里是时间", "周明远(00:00:12): 先做东段\n孔工(00:00:31): 好"],
    ["字幕", "1\n00:00:02,000 --> 00:00:05,000\n先做东段\n\n2\n00:00:05,500 --> 00:00:07,000\n好"],
    ["开头有几行说明", "文件名 1218上午.m4a\n录音开始 09:46\n\n[00:00] 1号　喂\n[00:38] 2号　哎"],
    ["Windows 的换行", "[00:00] 1号　喂\r\n[00:38] 2号　哎\r\n"],
  ])("%s", (_, text) => {
    expect(guessKind(text)).toBe("recording");
  });
});

describe("很像录音，其实不是", () => {
  it.each([
    ["按日期列的事", "22号　交样例\n24号　开例会\n28号　报价", "note"],
    ["说的是几号墩", "7号墩朝北那面看不清\n8号墩没拍到\n7号墩要补拍", "note"],
    ["日程", "14:00 开会\n15:30 见客户\n17:00 交样例", "note"],
    ["只有一行有时间", "[00:12] 这里再听一遍\n问闫姐报价", "note"],
    ["句子里提到时间", "录到 00:38 那里有人说周一给\n回头再听一遍", "note"],
    ["聊天，不是半夜从 0 点数起的", "13:46　周明远\n表发你了\n\n13:48　周明远\n照这个做", "chat"],
  ])("%s", (_, text, kind) => {
    expect(guessKind(text)).toBe(kind);
  });
});

describe("聊天", () => {
  it.each([
    ["名字在前", "周明远 13:52\n单独发我"],
    ["时间在前", "13:52 周明远\n单独发我"],
    ["带日期和秒", "周明远 2026/12/18 13:52:11\n单独发我\n\n林可 2026/12/18 13:53:20\n好"],
    ["日期在最前面", "2026-12-18 13:52:11 周明远\n单独发我"],
    ["写了星期", "周明远 星期五 13:52\n单独发我"],
    ["姓周，名字里还有一", "周一鸣 昨天 下午1:52\n单独发我"],
    ["名字里有字母和数字", "A0五金批发小刘 11:02\n以后都发给他"],
  ])("%s", (_, text) => {
    expect(guessKind(text)).toBe("chat");
  });
  it("只粘了一句话，写明是别人发的", () => {
    expect(guessKind("批了，两座一起拍", { by: "周明远" })).toBe("chat");
  });
});

describe("便签", () => {
  it.each([
    ["随手写的", "问闫姐报价\n周一5点前交样例"],
    ["第一行是期限", "周一 17:00\n给一页样例"],
    ["第一行是期限，写了上午", "明天上午 9:00\n给一页样例"],
    ["第一行是日期和时间", "12 月 18 日 11:58　手机便签\n催小表"],
  ])("%s", (_, text) => {
    expect(guessKind(text)).toBe("note");
    expect(guessKind(text, { by: "林可" })).toBe("note");
  });
});

describe("表格", () => {
  it.each([
    ["从 Excel 粘贴的", "桥名\t桥墩编号\t朝向\n望桐桥\tP07\t"],
    ["csv 的文字", "桥名,桥墩编号,朝向\n望桐桥,P07,"],
    ["表里有名字和时间", "姓名\t时间\n周明远\t13:52\n孔工\t14:10"],
  ])("%s", (_, text) => {
    expect(guessKind(text)).toBe("sheet");
  });
});

describe("传的是文件", () => {
  it.each<[string, string, MaterialKind]>([
    ["小表照片.PNG", "桥名,桥墩编号\n望桐桥,P07", "image"],
    ["聊天截图.jpg", "周明远 13:52\n单独发我", "image"],
    ["索引.xlsx", "桥名,桥墩编号", "sheet"],
    ["索引.csv", "桥名,桥墩编号", "sheet"],
    ["招标要求.docx", "一、正文用四号仿宋", "document"],
    ["现场录音.docx", "说话人1 00:02\n放这儿？\n说话人2 00:10\n行", "recording"],
    ["现场录音.txt", "[00:00] 1号　喂\n[00:38] 2号　哎", "recording"],
    ["微信.txt", "13:46　周明远\n表发你了", "chat"],
    ["便签.txt", "催小表", "note"],
  ])("%s", (fileName, text, kind) => {
    expect(guessKind(text, { fileName })).toBe(kind);
  });
});
