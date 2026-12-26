// 每句话是谁说的、说的时候谁在场。由代码看材料的格式，不听模型的：它认错一个人，不该说的就可能说给错的人听。
import type { Material } from "../../shared/types";
import { OWNER, type Roster } from "../names";
import { linesOf, unique } from "../text";
import { labelAt, type Speakers } from "./speakers";

export interface Voice {
  /** null 是听不出是谁；undefined 是这种材料从格式上看不出来，只能问模型 */
  speaker: string | null | undefined;
  /** 在场的人，不含使用者 */
  present: string[];
  /** 这句话他一定知道：是他自己说的，或者当时只有他和使用者两个人 */
  knower: string | null;
}

const DATE = String.raw`(?:\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?[\s　]+)?`;
const CLOCK = String.raw`[\[【(（]?(\d{1,2}(?::\d{2}){1,2})[\]】)）]?`;
const AT_START = new RegExp(`^[\\s　]*${DATE}${CLOCK}[\\s　]+`);
const AT_END = new RegExp(`[\\s　]+${DATE}${CLOCK}[\\s　]*$`);
const LONGEST_NAME = 20;

/** 聊天里标着"谁说的"那一行："09:15　某某""某某 09:15""某某：……"。不是这种行就返回 null */
function senderAt(line: string, roster: Roster): { name: string | undefined } | null {
  const rest = line.replace(AT_START, "").replace(AT_END, "").trim();
  const timed = rest !== line.trim();
  const [, first = "", mark = ""] = /^([^\s　：:]+)([\s　]*[：:]|[\s　]|$)/.exec(rest) ?? [];
  if (roster.knows(rest)) return timed ? { name: roster.nameOf(rest) } : null;
  if (roster.knows(first) && (timed || /[：:]/.test(mark))) return { name: roster.nameOf(first) };
  // 像是换了个人，但不认识：不能还算在上一个人头上
  return timed && rest && rest.length <= LONGEST_NAME && !/[，。！？,!?]/.test(rest) ? { name: undefined } : null;
}

const seconds = (line: string) => AT_START.exec(line)?.[1]?.split(":").reduce((sum, n) => sum * 60 + Number(n), 0);

/** 几段录音拼成一份时，时间会从 0 重新数。前一段在场的人，后一段不一定还在 */
function segments(lines: string[]): number[] {
  let segment = 0;
  let last = 0;
  return lines.map(line => {
    const now = seconds(line) ?? last;
    if (now < last) segment++;
    last = now;
    return segment;
  });
}

const others = (list: (string | null | undefined)[]) => unique(list.filter(n => typeof n === "string" && n !== OWNER)) as string[];

interface Turn {
  speaker: Voice["speaker"];
  /** 看得出换了人在说，但没认出来是谁 */
  stranger: boolean;
}

/** 这一行换成了谁在说。不是换人的那种行，返回 null */
function turnAt(line: string, kind: Material["kind"], speakers: Speakers, roster: Roster): Turn | null {
  const label = labelAt(line, kind);
  if (label) return speakers[label] ? { speaker: roster.nameOf(speakers[label]), stranger: false } : { speaker: null, stranger: true };
  const sender = senderAt(line, roster);
  return sender && { speaker: sender.name, stranger: !sender.name };
}

/** 有没认出来的人在场时，使用者的话可能是小声跟那个人说的，不能当成认出来的这位也听到了 */
const knowerOf = (speaker: Voice["speaker"], present: string[], stranger: boolean) =>
  speaker && speaker !== OWNER ? speaker : present.length === 1 && !stranger ? present[0]! : null;

/** 每一行各是谁说的、谁在场，按 linesOf 的行来 */
export function listen(material: Material, speakers: Speakers, roster: Roster): Voice[] {
  const lines = linesOf(material.text).map(l => l.text);
  const writer = others([material.by && roster.nameOf(material.by)]);
  const { kind } = material;
  const isTalk = kind === "recording" || kind === "chat" || kind === "image" || Object.keys(speakers).length > 0;
  // 卡片、便签、表格：写的人自己知道，别人都不算在场
  if (!isTalk) return lines.map(() => ({ speaker: undefined, present: writer, knower: writer[0] ?? null }));

  let turn: Turn = { speaker: undefined, stranger: false };
  const turns = lines.map(line => (turn = turnAt(line, kind, speakers, roster) ?? turn));
  const isChat = kind === "chat" || kind === "image";
  // "微信：某某"：他没说话，也看得到这个聊天
  const readers = isChat ? [...roster.mentionedIn(/[：:](.+)$/.exec(material.title)?.[1] ?? ""), ...writer] : [];
  const segment = isChat ? lines.map(() => 0) : segments(lines);
  const rooms = new Map(unique(segment).map(s => {
    const here = turns.filter((_, i) => segment[i] === s);
    return [s, { present: others([...here.map(t => t.speaker), ...readers]), stranger: here.some(t => t.stranger) }] as const;
  }));
  return turns.map(({ speaker }, i) => {
    const { present, stranger } = rooms.get(segment[i]!)!;
    return { speaker, present, knower: knowerOf(speaker, present, stranger) };
  });
}
