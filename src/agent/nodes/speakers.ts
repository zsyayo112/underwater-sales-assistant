// 认人：录音转写里只有"1号""说话人A"。先只看这份录音，判断每个编号是谁；还认不出的，再拿别的材料对一遍。
import type { Material } from "../../shared/types";
import { mayBeCalled, OWNER, Roster } from "../names";
import { MATCH, SPEAKERS } from "../prompts";
import { askJson, type Run } from "../run";
import { findQuote, groupBy, isPlain, linesOf, pairs as twoByTwo, unique } from "../text";

/** 每家转写软件的写法不一样："[00:12] 1号""00:00:12 说话人1""发言人A：" */
const CLOCK = String.raw`[\[【(（]?(?:\d{1,2}:)?\d{1,2}:\d{2}(?:\.\d+)?[\]】)）]?[ \t　]*`;
const LABEL = String.raw`(?:说话人|发言人|讲话人|speaker)[ \t]*(?:\d+|[a-z])|\d+[ \t]*号|不明|未知`;
const labelPattern = (clock: string) => new RegExp(`^[ \\t　]*${clock}(${LABEL})(?=[ \\t　:：]|$)`, "i");
const AFTER_CLOCK = labelPattern(CLOCK);
const ANYWHERE = labelPattern(`(?:${CLOCK})?`);

/** 这一行开头的编号。便签里的"22号　交东西"说的是日期，所以不是录音时，前面要有时间才算 */
export const labelAt = (line: string, kind: Material["kind"]): string | null => (kind === "recording" ? ANYWHERE : AFTER_CLOCK).exec(line)?.[1] ?? null;

export const labelsIn = (m: Material): string[] => unique(m.text.split(/\r?\n/).map(line => labelAt(line, m.kind)).filter(l => l !== null));

const isUnknown = (label: string) => label === "不明" || label === "未知";

/** 写的是编号，不是人名 */
export const isLabel = (name: string) => new RegExp(`^(?:${LABEL})$`, "i").test(name.trim());

/** 编号 → 名字；认不出来的是 null */
export type Speakers = Record<string, string | null>;

/** 没认出来的编号，写进记录时的写法。"1号"后面要加字，不然以后换成名字时，会和"1号墩""1号楼"分不开 */
export const callOf = (label: string) => (/^\d/.test(label) ? `${label}说话人` : label);

/** 一个人连着说的几行算一轮 */
function turnsOf(material: Material): { label: string | null; text: string }[] {
  const turns: { label: string | null; text: string }[] = [];
  for (const { text } of linesOf(material.text).filter(l => l.text.trim())) {
    const label = labelAt(text, material.kind);
    const last = turns.at(-1);
    if (last && (!label || label === last.label)) last.text += `\n${text}`;
    else turns.push({ label, text });
  }
  return turns;
}

/** 说的是不是销售本人，"某工""小某"也认 */
const isOwner = (call: string) => new Roster([call]).nameOf(call) === OWNER;

/** 自己不会喊自己：他的话里叫过这个名字，又不是在报名字，那就不是他 */
const callsOther = (said: string, name: string) => said.replaceAll(new RegExp(`我(?:是|叫|姓|就是)?[ ，]?${name}`, "g"), "").includes(name);

/**
 * 只看这份录音本身，不参考别的材料。这样以后加了别的材料，录音也不用重新认、重新读。
 * 认错一个人，就会把话说给不该听的人，所以模型认出来的还要代码核对：
 * 名字在录音里出现过，有一句对得上的原话，不是他自己喊别人的名字。
 */
export async function nameSpeakers(run: Run, material: Material): Promise<Speakers> {
  const labels = labelsIn(material);
  if (labels.every(isUnknown)) return Object.fromEntries(labels.map(l => [l, null]));
  const { speakers } = await askJson(run, SPEAKERS, `销售本人：${OWNER}\n录音标题：${material.title}\n录音里的编号：${labels.join("、")}\n\n${material.text}`);
  const turns = turnsOf(material);
  const saidBy = (label: string) => turns.filter(t => t.label === label).map(t => t.text).join("\n");
  /** 看得见"有人叫他，他接着说话" */
  const answers = (label: string, call: { test(text: string): boolean }) => turns.some((t, i) => t.label !== label && call.test(t.text) && turns[i + 1]?.label === label);
  const named = Object.fromEntries(labels.map((label): [string, string | null] => {
    const guess = speakers.find(s => s.label.trim() === label);
    if (!guess?.name || isUnknown(label) || !guess.quote || !findQuote(material.text, guess.quote) || !material.text.includes(guess.name)) return [label, null];
    // "您好，某某"像是在喊别人，其实是销售进门报自己的名字：别人叫过她、她接着答了，就是她
    const isHer = isOwner(guess.name) && answers(label, mayBeCalled(OWNER));
    return [label, isHer || !callsOther(saidBy(label), guess.name) ? guess.name : null];
  }));
  // 转写会把一个人拆成两个编号，也可能是认错了一个。两个编号同名时，要看得见有人叫他，他接着说话才算
  return Object.fromEntries(Object.entries(named).map(([label, name]) => {
    const isShared = name && Object.values(named).filter(n => n === name).length > 1;
    return [label, isShared && !answers(label, { test: text => text.includes(name) }) ? null : name];
  }));
}

// ---------- 录音自己认不出来的 ----------

/** 别的材料里说到过的一个人 */
export interface Known {
  name: string;
  calls: string[];
  /** 说到他的那几行，和他自己说的话 */
  lines: string[];
}

const LONGEST_TALK = 6000;

/** 每个编号说的话，连同前后各一轮 */
function talkAround(material: Material, labels: string[]) {
  const turns = turnsOf(material);
  const isTheirs = (i: number) => labels.includes(turns[i]?.label ?? "");
  return {
    text: turns.filter((_, i) => isTheirs(i - 1) || isTheirs(i) || isTheirs(i + 1)).map(t => t.text).join("\n").slice(0, LONGEST_TALK),
    saidBy: (who: string) => turns.filter(t => t.label === who).map(t => t.text).join("\n"),
  };
}

/** 两句话里有同一样东西。"我""这个"这些到处都有的字不算 */
const shareWords = (a: string, b: string) => [...twoByTwo(a)].some(p => twoByTwo(b).has(p) && !isPlain(p));

/** 出现得最多的那一个；有两个一样多，就是分不清 */
function clearWinner(names: string[]): string | null {
  const counts = [...groupBy(names, n => n)].map(([name, same]) => ({ name, count: same.length })).sort((a, b) => b.count - a.count);
  return counts[0] && counts[0].count > (counts[1]?.count ?? 0) ? counts[0].name : null;
}

/**
 * 录音里没人叫过他的名字，光听认不出来；可别的材料里写着他要办的事，对得上就知道是谁。
 * 认错了会把话说给不在场的人听，所以每条证据两边都要抄出原话，代码核对过才算。录音不用重读，读的时候写的是编号。
 */
export async function matchSpeakers(run: Run, material: Material, speakers: Speakers, people: Known[]): Promise<Speakers> {
  const left = Object.keys(speakers).filter(label => !speakers[label] && !isUnknown(label));
  const taken = Object.values(speakers);
  const free = people.filter(p => !p.calls.some(c => taken.includes(c)));
  if (!left.length || !free.length) return speakers;

  const talk = talkAround(material, left);
  const known = Object.entries(speakers).filter(([, name]) => name).map(([label, name]) => `${label} = ${name}`).join("；");
  const { pairs } = await askJson(run, MATCH, [
    `销售本人：${OWNER}`,
    `已经认出来的：${known || "一个都没有"}`,
    `没认出来的编号：${left.join("、")}`,
    `\n# 别的材料里说到的人\n${free.map(p => `## ${p.name}${p.calls.length > 1 ? `（也叫${p.calls.filter(c => c !== p.name).join("、")}）` : ""}\n${p.lines.map(l => `- ${l}`).join("\n")}`).join("\n")}`,
    `\n# 录音《${material.title}》\n${talk.text}`,
  ].join("\n"));

  const proofs = pairs.flatMap(({ label, name, said, known: written, same }) => {
    const person = free.find(p => p.calls.includes(name.trim()));
    if (!same || !said || !written || !person || !left.includes(label) || person.calls.some(c => callsOther(talk.saidBy(label), c))) return [];
    const isReal = findQuote(talk.saidBy(label), said) && findQuote(person.lines.join("\n"), written) && shareWords(said, written);
    return isReal ? [{ label, name: person.name, said, written }] : [];
  });
  const found: Speakers = { ...speakers };
  for (const label of left) {
    const name = clearWinner(proofs.filter(p => p.label === label).map(p => p.name));
    // 一个人最多是一个编号
    if (!name || clearWinner(proofs.filter(p => p.name === name).map(p => p.label)) !== label) continue;
    found[label] = name;
    const { said, written } = proofs.find(p => p.label === label && p.name === name)!;
    run.note("分项目", `《${material.title}》里的${label}，对照别的材料，看是${name}：他说“${said}”，材料里有“${written}”`);
  }
  return found;
}
