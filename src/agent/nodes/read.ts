// 读材料：切成一段一段，每段单独读，记下有用的事。
import type { z } from "zod";
import type { Material } from "../../shared/types";
import { calendar, dayOf, showTime } from "../dates";
import { OWNER } from "../names";
import { READ } from "../prompts";
import { askJson, type Run } from "../run";
import { cut, type Line, linesOf } from "../text";
import { callOf, type Speakers } from "./speakers";

const PIECE_SIZE = 2000;
/** 带上前后几行，只为了让模型看懂这段的开头和结尾：问在这一段最后、答在下一段开头的，不能当成没人答 */
const LINES_AROUND = 3;
const CALENDAR_DAYS = 15;

const KIND = { card: "项目卡", recording: "录音转写", note: "便签", chat: "聊天记录", sheet: "表格", image: "图片里的文字", document: "文件", other: "其他" };

export interface Piece {
  material: Material;
  speakers: Speakers;
  before: Line[];
  lines: Line[];
  after: Line[];
}

export type ReadAnswer = z.infer<typeof READ.schema>;

export interface PieceNotes {
  piece: Piece;
  answer: ReadAnswer;
}

export function cutMaterial(material: Material, speakers: Speakers): Piece[] {
  const all = linesOf(material.text);
  return cut(all, PIECE_SIZE).map(lines => {
    const start = all.indexOf(lines[0]!);
    const end = start + lines.length;
    return { material, speakers, lines, before: all.slice(Math.max(0, start - LINES_AROUND), start), after: all.slice(end, end + LINES_AROUND) };
  });
}

const numbered = (lines: Line[]) => lines.filter(l => l.text.trim()).map(l => `${l.no}｜${l.text}`).join("\n");

/** 不写"第几段、共几段"，也不写属于哪个项目：后面加了几行、新建了项目，前面的段都不用重读，最多重读紧挨着的那一段 */
function describePiece({ material: m, speakers, before, lines, after }: Piece): string {
  const who = Object.entries(speakers).map(([label, name]) => `${label} = ${name ?? `没认出来，写成“${callOf(label)}”`}`).join("；");
  return [
    `销售本人：${OWNER}`,
    `材料：${m.title}（${KIND[m.kind]}）`,
    `时间：${m.time ? `${dayOf(m.time)}，${showTime(m.time)}` : "不知道，不要换算日期"}`,
    `谁写的：${m.by ?? "不止一个人，或者没写"}`,
    ...(who ? [`编号是谁：${who}`] : []),
    ...(m.time ? [`日历：${calendar(dayOf(m.time), CALENDAR_DAYS)}`] : []),
    ...(before.length ? [`\n# 前面几行（只用来看懂上下文）\n${numbered(before)}`] : []),
    `\n# 要读的内容\n${numbered(lines)}`,
    ...(after.some(l => l.text.trim()) ? [`\n# 后面几行（只用来看懂上下文）\n${numbered(after)}`] : []),
  ].join("\n");
}

export async function readPiece(run: Run, piece: Piece): Promise<PieceNotes> {
  return { piece, answer: await askJson(run, READ, describePiece(piece)) };
}
