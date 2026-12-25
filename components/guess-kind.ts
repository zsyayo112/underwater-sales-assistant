// 猜一份材料是什么，林可只管粘贴或者选文件，不用自己挑。猜错了，改材料时还能改。
// 录音最要紧：认出是录音，助手才会去认"1号""说话人A"是谁，把话记在对的人头上。
import type { MaterialKind } from "@/src/shared/types";

/** 使用者自己写的，才算便签 */
const ME = "林可";

const SPACE = String.raw`[ \t　]`;
const CLOCK = String.raw`\d{1,2}:\d{2}(?::\d{2})?`;
const NAME = String.raw`[^\s\d:：，。！？,!?（(][^\s:：，。！？,!?（(]{0,11}`;

/** 录音转写里一句话的开头，每家软件写法不一样 */
const RECORDING = [
  // [00:38] 2号　……
  new RegExp(String.raw`^[\[【]${CLOCK}`),
  // 00:00:02 说话人1　……；发言人A：……
  new RegExp(String.raw`^(?:${CLOCK}${SPACE}+)?(?:说话人|发言人|讲话人|speaker)${SPACE}*(?:\d+|[a-z])(?![\da-z])`, "i"),
  // 00:12 1号　……
  new RegExp(String.raw`^${CLOCK}${SPACE}+\d+号`),
  // 00:00:12 某某；某某 00:12；某某(00:00:12): ……。从 0 点数起的，是录音的第几分钟，不是几点钟
  new RegExp(String.raw`^(?:${NAME}${SPACE}*)?[(（]?0?0:\d{2}(?::\d{2})?(?![\d:])`),
];

function isRecording(lines: string[]): boolean {
  const numbers = lines.map(line => /^(\d{1,2})号[\s:：]/.exec(line)?.[1]).filter(number => number !== undefined);
  // 前面没有时间，只写"几号"的，也可能是日期（"22号 交东西"）。有 1 号，或者同一个号说过两次话，才算人的编号
  const arePeople = numbers.includes("1") || new Set(numbers).size < numbers.length;
  const marked = lines.filter(line => RECORDING.some(pattern => pattern.test(line)));
  return marked.length + (arePeople ? numbers.length : 0) >= 2;
}

const DAY = String.raw`(?:(?:\d{2,4}[-/.年])?\d{1,2}[-/.月]\d{1,2}日?|[前昨今明后]天|(?:星期|周)[一二三四五六日天])`;
const HALF_DAY = "(?:上午|下午|早上|中午|晚上)";
/** 聊天里单独占一行的"谁、几点"："某某 13:52""13:52　某某"。"周一 17:00"里没有人名；姓周的有人名 */
const SENDER = [
  new RegExp(String.raw`^(?!${DAY}?${HALF_DAY}?${SPACE})${NAME}${SPACE}+(?:${DAY}${SPACE}+)?${HALF_DAY}?${CLOCK}$`),
  new RegExp(String.raw`^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}${SPACE}+)?${CLOCK}${SPACE}+${NAME}$`),
];

/** 后面要跟着他说的话。一行接一行都是"几点、什么事"的，是日程 */
function isChat(lines: string[]): boolean {
  const senders = lines.map(line => SENDER.some(pattern => pattern.test(line)));
  return senders.some((isSender, at) => isSender && senders[at + 1] === false);
}

/** 从 Excel 粘贴过来的，格子之间是制表符；csv 每一行的英文逗号一样多 */
function isSheet(lines: string[]): boolean {
  const commas = lines.map(line => line.split(",").length - 1);
  return lines.some(line => line.includes("\t")) || (lines.length > 1 && commas[0]! >= 2 && new Set(commas).size === 1);
}

export function guessKind(text: string, { fileName = "", by = null }: { fileName?: string; by?: string | null } = {}): MaterialKind {
  const ending = fileName.toLowerCase().split(".").pop()!;
  if (["png", "jpg", "jpeg"].includes(ending)) return "image";
  if (["xlsx", "csv"].includes(ending)) return "sheet";
  const lines = text.split("\n").map(line => line.trim()).filter(Boolean);
  // 转写软件常常存成 Word，所以先看里面的字，再看是不是 docx
  if (isRecording(lines)) return "recording";
  if (ending === "docx") return "document";
  if (isChat(lines)) return "chat";
  if (isSheet(lines)) return "sheet";
  // 只有一句话，看不出是什么：写明是别人发的，就是聊天
  return by && by !== ME ? "chat" : "note";
}
