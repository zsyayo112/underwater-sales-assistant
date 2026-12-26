// 1,000 份材料：10 个项目放在一个访客里，一起点整理。看关键信息丢没丢、有没有重复读、只改一份时是不是只读一份。
import { monitorEventLoopDelay } from "node:perf_hooks";
import { foundKeys, KEYS, makeBulk, type BulkMaterial } from "../../data/simulated/make-bulk";
import type { Knowledge, NewMaterial } from "../../src/shared/contracts";
import { isPeak } from "../../src/agent/prices";
import type { Fact } from "../../src/shared/types";
import { billFor, type Bill, type Meter } from "./meter";
import { cell, short, table, type Check } from "./report";
import { type Finished, openRoom, organize, type Room, secondsSince } from "./room";

export const VISITOR = "bulk";
/** 最后一份材料是 12 月 17 日的 */
export const NOW = "2026-12-18T09:00:00+08:00";
/** 每个项目只埋了 1 条有用的。结论比这多，就是把闲聊也当回事了 */
const TOO_MANY = 10;
const MOST_AT_ONCE = 20;
/** 加了新消息以后，没动过的项目挑几个再点一次 */
const CLICK_AGAIN = 3;
/** 卡住超过这么多秒，在报告最上面提醒 */
const LONG_PAUSE = 3;

/** 给第 3 个项目的新消息，推翻 K03。开头照着原话写：假模型只会按字面比，这样它也认得出说的是同一件事 */
const TARGET = KEYS[2]!;
const NEW_MARK = "F35";
const NEWS: NewMaterial = {
  projectId: TARGET.projectId, kind: "chat", title: "微信：翟经理", by: null, time: "2026-12-18T08:42:00+08:00", origin: "simulated",
  text: `12 月 18 日｜翟经理（鲸背湾风电场）\n\n08:40　翟经理\n这回只拍F27和F31两台不算数了，改成只拍${NEW_MARK}一台，别的还是等开春\n\n08:42　林可\n收到`,
};

/** 点了一次（或者一起点了几个）整理 */
export interface Phase {
  seconds: number;
  projects: Finished[];
  /** 读的是哪几份，读了几次就写几次 */
  reads: string[];
  bill: Bill;
  atOnce: number;
  /** 程序最长一次顾不上别的事有几秒。这段时间里，同一个网站上别人的页面也打不开 */
  longestPause: number;
}

export interface BulkRaw {
  /** 造材料时的编号 → 存进资料库以后的编号 */
  ids: Record<string, string>;
  phases: Record<"all" | "news" | "again" | "removed" | "restored", Phase>;
  first: Record<string, Knowledge>;
  added: Knowledge;
  /** 只加了第 3 个项目的消息、只整理了它，别的项目里哪几个跟着变了 */
  moved: string[];
  /** 没动过的项目挑几个再点一次，哪几个的结果变了 */
  movedAgain: string[];
  removedId: string;
  removed: Knowledge;
  restored: Knowledge;
  memoryMB: number;
  /** 从几点到几点 */
  between: [string, string];
  peakRequests: number;
}

// ---------- 跑 ----------

/** 往空的资料库里放：不带示例材料，每个项目头 each 份，都放就是正好 1,000 份 */
export function fill({ store }: Pick<Room, "store">, each = 100): { projects: string[]; ids: Record<string, string> } {
  const { projects, materials } = makeBulk();
  for (const project of projects) store.addProject(VISITOR, project);
  store.saveSettings(VISITOR, { now: NOW });
  for (const { id } of projects) store.saveSettings(VISITOR, { now: NOW }, id);
  const mine = projects.flatMap(p => materials.filter(m => m.projectId === p.id).slice(0, each));
  const ids = Object.fromEntries(mine.map(m => [m.id, store.addMaterial(VISITOR, m).id]));
  return { projects: projects.map(p => p.id), ids };
}

export const contentOf = ({ headline, facts, todos, drafts }: Knowledge) => JSON.stringify({ headline, facts, todos, drafts });
/** 加了材料，每个项目都会显示"该重新整理了"，这一项不算动了 */
const untouched = (k: Knowledge) => JSON.stringify({ ...k, isStale: null });

/** 每份材料的头两行都不一样。看问的内容里有哪一份的头两行，就知道读的是哪份；不能比整段提示词，里面要是带了项目名就认不出是同一份 */
export function whichRead(prompt: string, materials: { id: string; text: string }[]): string {
  const found = materials.find(m => m.text.split("\n").filter(line => line.trim()).slice(0, 2).every(line => prompt.includes(line)));
  return found?.id ?? "认不出是哪份";
}

export async function runBulk(meter: Meter, keep: (raw: Partial<BulkRaw>) => void, say: (line: string) => void): Promise<BulkRaw> {
  const room = openRoom(meter.gate);
  const { store } = room;
  try {
    const { projects, ids } = fill(room);
    const target = TARGET.projectId;
    const others = projects.filter(id => id !== target);
    const known: { id: string; text: string }[] = makeBulk().materials;
    const look = (id: string) => store.knowledge(VISITOR, id);
    const lookAll = (list: string[]) => Object.fromEntries(list.map(id => [id, look(id)]));

    const measure = async (name: string, list: string[]): Promise<Phase> => {
      const [asked, read, start] = [meter.requests.length, meter.reads.length, performance.now()];
      meter.mostAtOnce();
      const pauses = monitorEventLoopDelay({ resolution: 10 });
      pauses.enable();
      const timer = setInterval(() => say(`  ${name}：${Math.round(secondsSince(start))} 秒，问了模型 ${meter.requests.length - asked} 次`), 15_000);
      const finished = await organize(room, VISITOR, list);
      clearInterval(timer);
      pauses.disable();
      const phase = {
        seconds: secondsSince(start), projects: finished, atOnce: meter.mostAtOnce(), bill: billFor(meter.requests.slice(asked)),
        longestPause: Math.round(pauses.max / 1e8) / 10,
        reads: meter.reads.slice(read).map(prompt => whichRead(prompt, known)),
      };
      say(`${name}：${spent(phase.seconds)}，读了 ${phase.reads.length} 块，一共问模型 ${phase.bill.requests} 次`);
      return phase;
    };

    const all = await measure("10 个项目一起整理", projects);
    const raw: Partial<BulkRaw> = { ids, first: lookAll(projects), memoryMB: Math.round(process.memoryUsage().rss / 1e6) };
    keep({ ...raw, phases: { all } as BulkRaw["phases"] }); // 最花钱的一步，马上存一份

    known.push({ id: "新消息", text: NEWS.text });
    raw.ids!["新消息"] = store.addMaterial(VISITOR, NEWS).id;
    const news = await measure("给第 3 个项目加 1 份新消息", [target]);
    raw.added = look(target);
    raw.moved = others.filter(id => untouched(look(id)) !== untouched(raw.first![id]!));

    const some = others.slice(0, CLICK_AGAIN);
    const again = await measure(`没动过的项目挑 ${CLICK_AGAIN} 个再点一次`, some);
    raw.movedAgain = some.filter(id => contentOf(look(id)) !== contentOf(raw.first![id]!));

    raw.removedId = middleOf(target);
    store.setMaterialRemoved(VISITOR, ids[raw.removedId]!, true);
    const removed = await measure("去掉中间 1 份", [target]);
    raw.removed = look(target);
    store.setMaterialRemoved(VISITOR, ids[raw.removedId]!, false);
    const restored = await measure("恢复这 1 份", [target]);
    raw.restored = look(target);

    const times = meter.requests.map(r => r.at).sort();
    return {
      ...raw, phases: { all, news, again, removed, restored },
      between: [times[0] ?? "", times.at(-1) ?? ""], peakRequests: times.filter(isPeak).length,
    } as BulkRaw;
  } finally {
    await room.close();
  }
}

/** 第 3 个项目正中间的那份聊天，避开埋着关键信息的 */
function middleOf(projectId: string): string {
  const mine: BulkMaterial[] = makeBulk().materials.filter(m => m.projectId === projectId);
  return mine.slice(mine.length / 2).find(m => m.kind === "chat" && !m.text.includes(TARGET.quote))!.id;
}

// ---------- 判 ----------

const alive = (k: Knowledge) => k.facts.filter(f => f.status === "有效");
const repeated = (list: string[]) => [...new Set(list.filter((x, i) => list.indexOf(x) !== i))];
const some = (list: string[], most = 5) => `${list.slice(0, most).join("、")}${list.length > most ? ` 等 ${list.length} 个` : ""}`;
/** 引了这份材料的 */
const citing = (facts: Fact[], materialId: string) => facts.filter(f => f.quotes.some(q => q.materialId === materialId));

export function judgeBulk(raw: BulkRaw, fake: boolean): Check[] {
  const { phases, first, added, ids } = raw;
  const total = Object.keys(ids).filter(id => id !== "新消息").length;
  const runs = Object.values(phases).flatMap(p => p.projects);
  const unfinished = runs.filter(r => r.state !== "完成");
  const unread = runs.flatMap(r => r.failed);
  const twice = repeated(phases.all.reads);
  const missed = KEYS.filter(k => !foundInFirst(raw).includes(k.id));
  const noisy = Object.entries(first).filter(([, k]) => alive(k).length > TOO_MANY);
  const mostAtOnce = Math.max(...Object.values(phases).map(p => p.atOnce));

  const news = citing(alive(added), ids["新消息"]!).filter(f => wordsOf(f).includes(NEW_MARK));
  const stillOld = alive(added).filter(f => f.quotes.some(q => q.materialId !== ids["新消息"] && q.text.includes(TARGET.quote.slice(0, 12))));
  const told = added.changes.filter(c => `${c.after}${c.before}`.includes(NEW_MARK) || c.before?.includes(TARGET.mark));
  const leftover = citing(raw.removed.facts, ids[raw.removedId]!);

  return [
    { rule: "每次整理都做完，没有读漏的材料", ok: !unfinished.length && !unread.length, saw: unfinished.length ? `没做完：${unfinished.map(r => `${r.projectId} ${r.state} ${r.error ?? ""}`).join("；")}` : unread.length ? `${unread.length} 份没读成：${short(unread[0]!.reason)}` : "都做完了" },
    { rule: `${total} 份材料每份只读一次`, ok: phases.all.reads.length === total && !twice.length, saw: `读了 ${phases.all.reads.length} 次${twice.length ? `，读了不止一次的：${some(twice)}` : ""}` },
    { rule: `${KEYS.length} 条关键信息都找到`, ok: !missed.length, saw: missed.length ? `漏了 ${missed.map(k => `${k.id}（${k.about}）`).join("、")}` : "都找到了" },
    { rule: `没有把闲聊当成结论（每个项目不超过 ${TOO_MANY} 条）`, ok: fake ? null : !noisy.length, saw: Object.entries(first).map(([id, k]) => `${id} ${alive(k).length} 条`).join("、") },
    { rule: `一个访客同一时刻不超过 ${MOST_AT_ONCE} 个请求`, ok: mostAtOnce <= MOST_AT_ONCE, saw: `最多 ${mostAtOnce} 个` },
    { rule: "加 1 份新消息，只读这 1 份", ok: phases.news.reads.join() === "新消息", saw: `读了 ${phases.news.reads.length} 份${phases.news.reads.length ? `：${some(phases.news.reads)}` : ""}` },
    { rule: "新消息推翻了原来的结论，旧的不再算数，页面上说得出变了什么", ok: news.length > 0 && !stillOld.length && told.length > 0, saw: [news.length ? `现在：${news[0]!.statement}` : `没有写着 ${NEW_MARK} 的有效结论`, stillOld.length ? `旧的还算数：${stillOld[0]!.statement}` : "旧的不算数了", told.length ? "变化里有" : "变化里没有"].join("；") },
    { rule: "其他 9 个项目一点没动", ok: !raw.moved.length, saw: raw.moved.length ? `跟着变了：${some(raw.moved)}` : "没动" },
    { rule: `没动过的项目挑 ${CLICK_AGAIN} 个再点一次，不用再读，结果也一样`, ok: !phases.again.reads.length && !raw.movedAgain.length, saw: `读了 ${phases.again.reads.length} 份，一共问模型 ${phases.again.bill.requests} 次；${raw.movedAgain.length ? `结果变了：${some(raw.movedAgain)}` : "结果一样"}` },
    { rule: "去掉 1 份，不用再读，结论里也不再引用它", ok: !phases.removed.reads.length && !leftover.length, saw: `读了 ${phases.removed.reads.length} 份；${leftover.length ? `还在引用它：${leftover[0]!.statement}` : "没有再引用"}` },
    { rule: "恢复这 1 份，一份都不用读，结果和去掉之前一字不差", ok: !phases.restored.reads.length && contentOf(raw.restored) === contentOf(added), saw: `读了 ${phases.restored.reads.length} 份，一共问模型 ${phases.restored.bill.requests} 次；${contentOf(raw.restored) === contentOf(added) ? "一字不差" : "结果不一样"}` },
  ];
}

const wordsOf = (f: Fact) => [f.statement, ...f.quotes.map(q => q.text)].join("\n");
/** 已经过时的不算找到 */
const foundInFirst = ({ first }: BulkRaw) => foundKeys(Object.values(first).flatMap(k => k.facts).filter(f => f.status !== "已过时"));

// ---------- 写进报告 ----------

export const spent = (seconds: number) => (seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${Math.round(seconds % 60)} 秒`);
const count = (n: number) => n.toLocaleString("en-US");
const steps = ({ steps: all }: Bill) => Object.entries(all).map(([use, n]) => `${use} ${n}`).join("、") || "0";
const PHASE_NAME: Record<keyof BulkRaw["phases"], string> = { all: "10 个项目一起整理", news: "给第 3 个项目加 1 份新消息", again: `没动过的挑 ${CLICK_AGAIN} 个再点一次`, removed: "去掉中间 1 份", restored: "恢复这 1 份" };

export function describeBulk(raw: BulkRaw, fake: boolean): string[] {
  const { phases, first, added } = raw;
  const found = foundInFirst(raw);
  const yuan = Object.values(phases).reduce((sum, p) => sum + p.bill.yuan, 0);
  const requests = Object.values(phases).reduce((sum, p) => sum + p.bill.requests, 0);
  const stateOf = (k: Knowledge) => (["有效", "待确认", "已过时"] as const).map(s => k.facts.filter(f => f.status === s).length);
  const noise = Object.entries(first).flatMap(([id, k]) => alive(k).filter(f => !wordsOf(f).replace(/[ ,]/g, "").includes(KEYS.find(key => key.projectId === id)!.mark)).slice(0, 3).map(f => [id, f.topic, f.statement]));
  const about = added.facts.filter(f => f.quotes.some(q => q.text.includes(TARGET.quote.slice(0, 12))));

  return [
    ...(phases.all.longestPause > LONG_PAUSE ? [`**要注意：** 一起整理时，程序有一次连着 ${phases.all.longestPause} 秒顾不上别的事。这段时间里，同一个网站上别人的页面也打不开。`, ""] : []),
    `10 个项目一起整理用了 ${spent(phases.all.seconds)}。${fake ? "钱和 token 都是假模型编的，不用看。" : `五次加起来 ${yuan.toFixed(2)} 元。`}`,
    "",
    "## 每一次整理",
    "",
    ...table(["哪一次", "用时", "读了几份", "问模型几次", "其中重试", "每一步几次", "读 / 按缓存价 / 写的 token", "多少元", "最多同时几个", "程序最长卡住"], (Object.keys(PHASE_NAME) as (keyof BulkRaw["phases"])[]).map(name => {
      const { seconds, reads, bill, atOnce, longestPause } = phases[name];
      return [PHASE_NAME[name], spent(seconds), reads.length, bill.requests, bill.retried, steps(bill), `${count(bill.tokens.input)} / ${count(bill.tokens.cached)} / ${count(bill.tokens.output)}`, bill.yuan.toFixed(3), atOnce, `${longestPause} 秒`];
    })),
    "",
    `- 按 DeepSeek 官方价算。${requests} 次请求在北京时间 ${raw.between[0].slice(5, 16).replace("T", " ")} 到 ${raw.between[1].slice(5, 16).replace("T", " ")} 之间，${raw.peakRequests} 次在高峰时段，按两倍算，其余按空闲时段。时段按答完的时间认；法定节假日代码认不出来，会算贵。`,
    `- 10 个项目整理完时，程序占了 ${raw.memoryMB} MB 内存。`,
    "",
    "## 每个项目",
    "",
    ...table(["项目", "用时", "有效 / 待确认 / 已过时的结论", "待办", "写好的内容", "埋的那条"], phases.all.projects.map(({ projectId, seconds }) => {
      const k = first[projectId]!;
      const key = KEYS.find(x => x.projectId === projectId)!;
      return [projectId, spent(seconds), stateOf(k).join(" / "), k.todos.length, k.drafts.length, `${key.id} ${key.about}：${found.includes(key.id) ? "找到了" : `**漏了**，原话是“${key.quote}”`}`];
    })),
    "",
    "## 除了埋的那条，还有哪些也成了结论（每个项目列 3 条）",
    "",
    ...(noise.length ? table(["项目", "类别", "结论"], noise) : ["没有。"]),
    "",
    "## 加了那份新消息以后",
    "",
    `- 新消息：${cell(NEWS.text.split("\n").find(line => line.includes(NEW_MARK))!)}`,
    ...about.map(f => `- 【${f.status}】${cell(f.statement)}${f.reason ? `（${cell(f.reason)}）` : ""}`),
    ...added.changes.slice(0, 5).map(c => `- 页面上的变化：${c.kind}，${cell(c.subject)}：${cell(c.before ?? "没有")} → ${cell(c.after ?? "没有")}`),
  ];
}
