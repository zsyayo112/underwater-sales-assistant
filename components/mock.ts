// 演示用的假数据，只在网址带 ?demo=1 时加载。内容照 docs/answers.md 写，原话都能在 mock-texts.ts 里找到。
import type { Change, Draft, Fact, Habit, Material, MaterialKind, Person, Project, Quote, RunLog, Todo } from "@/src/shared/types";
import { PRODUCT, TEXTS } from "./mock-texts";

export const BRIDGE = "bridge";
export const RESERVOIR = "reservoir";
export const UNIVERSITY = "university";
export const SAMPLE_NOW = "2026-12-18T14:10:00+08:00";

export const projects: Project[] = [
  { id: BRIDGE, name: "北洄河跨河桥梁水下巡查", code: "CT-26110" },
  { id: RESERVOIR, name: "砚湖大坝水下检查及进水口杂物清理", code: "CT-26114" },
  { id: UNIVERSITY, name: "近岸水下观测移动实验平台", code: "CT-26107" },
];

// ---------- 材料 ----------

type TextId = keyof typeof TEXTS;
function given(id: TextId, projectId: string, kind: MaterialKind, title: string, time: string, by: string | null): Material {
  return { id, projectId, kind, title, time, by, text: TEXTS[id], origin: "given", removed: false, version: 1, addedAt: SAMPLE_NOW };
}

export const materials: Material[] = [
  given("b-card", BRIDGE, "card", "项目卡 CT-26110", "2026-12-14T10:19:00+08:00", "林可"),
  given("b-recording", BRIDGE, "recording", "现场录音转写", "2026-12-18T09:46:00+08:00", null),
  given("b-note", BRIDGE, "note", "手机便签", "2026-12-18T11:58:00+08:00", "林可"),
  given("b-sheet", BRIDGE, "sheet", "望桐桥巡查影像索引.xlsx（节选）", "2026-12-18T13:46:00+08:00", "贺旭"),
  given("b-chat-hexu", BRIDGE, "chat", "微信：贺旭", "2026-12-18T14:09:00+08:00", null),
  given("c-card", RESERVOIR, "card", "项目卡 CT-26114", "2026-12-15", "林可"),
];

export const product = PRODUCT;

// ---------- 项目情况 ----------

const VISIT = "2026-12-18T09:46:00+08:00";
const NOTE = "2026-12-18T11:58:00+08:00";
const CARD = "2026-12-14T10:19:00+08:00";
const BOTH = ["贺旭", "袁工"];
const HEXU = ["贺旭"];
const quote = (materialId: TextId | "product", text: string): Quote => ({ materialId, text });

function fact(id: string, topic: Fact["topic"], subject: string, statement: string, quotes: Quote[], more: Partial<Fact>): Fact {
  return {
    id, projectId: BRIDGE, topic, subject, statement, quotes, status: "有效", rule: false, who: null, time: VISIT,
    audience: [], replacedBy: null, reason: null, confirmedByUser: false, ...more,
  };
}

export const facts: Fact[] = [
  fact("scope", "范围", "拍几座桥", "先只拍望桐桥。南渡还没列进去，要等袁工跟处里谈。", [
    quote("b-recording", "王桐桥，我们现在就卡它，另外一个，你说的另外一个南渡我现在都没列进去"),
    quote("b-recording", "先把这一个拍回来我看看嘛"),
  ], { who: "袁工", audience: BOTH }),
  fact("scope-old", "范围", "拍几座桥", "望桐、南渡两座桥一起拍", [quote("b-card", "望桐、南渡两座桥想一起看")], {
    who: "贺旭", time: CARD, audience: BOTH, status: "已过时", replacedBy: "scope", reason: "袁工 12/18 说先只拍望桐桥。",
  }),
  fact("price", "价格", "拍桥的价", "还没定。只拍望桐桥，要重新问闫姐。", [quote("b-note", "6万8算的两座，只跑望桐怎么算？问闫姐")], {
    who: "林可", time: NOTE, status: "待确认", reason: "等闫姐回价。",
  }),
  fact("price-old", "价格", "拍桥的价", "6.8 万元", [
    quote("b-recording", "六八那个上回是您问我如果两个地方跑一次，大概怎么弄，我还没让他们算出差"),
    quote("b-card", "预估金额　6.8 万元"),
  ], { who: "林可", time: CARD, status: "已过时", replacedBy: "price", reason: "两座桥的大概数，还没算差旅。" }),
  fact("sheet", "资料", "小表", "许嘉禾的小表 13:46 已经收到。", [quote("b-chat-hexu", "📎 望桐桥巡查影像索引.xlsx")], {
    who: "贺旭", time: "2026-12-18T13:46:00+08:00", audience: HEXU,
  }),
  fact("sheet-old", "资料", "小表", "还没收到，要催贺旭", [quote("b-note", "许工那个小表还没收到，催下贺工")], {
    who: "林可", time: NOTE, status: "已过时", replacedBy: "sheet", reason: "贺旭 13:46 已经发来了。",
  }),
  fact("machine-config", "价格", "机器按什么配置报", "还没定：是标准包，还是再加一个配件，等贺旭回。", [
    quote("b-chat-hexu", "按上回那套标准包报？"),
    quote("b-chat-hexu", "他们还提了个什么配件，晚上回你"),
  ], { who: "贺旭", time: "2026-12-18T14:09:00+08:00", audience: HEXU, status: "待确认", reason: "贺旭说晚上回。" }),
  fact("site", "时间", "机器周二能不能到场", "还没定。进场的手续没拿到，先不答应。", [
    quote("b-recording", "机器过来要……那个进场的我都还没拿到"),
  ], { who: "林可", status: "待确认", reason: "进场手续还没拿到。" }),
  fact("video-jump", "交付物", "点照片跳到视频", "还不知道能不能做。产品说明里没写，先问研发。", [
    quote("b-note", "能不能点照片直接跳到视频那几秒？"),
    quote("product", "标准包包括主机、控制端、照明和可见光相机，能录像、拍照、回看。"),
  ], { who: "林可", time: NOTE, status: "待确认", reason: "等研发回。" }),
  fact("pier-8", "其他", "8 号墩要不要也写", "录音里有人说“写七跟八”，听不出是谁。先按 7 号墩做。", [
    quote("b-recording", "你就写七跟八"),
  ], { status: "待确认", reason: "听不出是谁说的。" }),
  fact("need", "客户要什么", "袁工真正要什么", "照片要对得上位置：哪座桥、哪个墩、哪一面、什么时候拍的、在视频的几分几秒，还能和上次同一个位置比。不只是画质。", [
    quote("b-recording", "等一下，不光清楚，上头我怎么知道哪儿？"),
    quote("b-recording", "两次是不是一个位置"),
    quote("b-recording", "能按你这个目录点回那个视频第几分钟几秒"),
  ], { who: "袁工", audience: BOTH }),
  fact("next", "时间", "下一步", "先交一页样例：周一（12/21）17:00 前给贺旭，贺旭转给袁工，袁工周二（12/22）带去例会。", [
    quote("b-recording", "周一五点前我传给贺工一版，他转您"),
    quote("b-recording", "最好周一发我，周二我带去例会"),
    quote("b-note", "周一5点前给贺工一页，记得写样例"),
  ], { who: "袁工", audience: BOTH }),
  fact("sample", "交付物", "样例页做什么", "做望桐桥 7 号墩，照小表的 7 列：桥名、桥墩编号、朝向、拍摄时间、原始文件名、视频时间点、现场备注。", [
    quote("b-chat-hexu", "他填了个7号，你们照这个做一页就行"),
    quote("b-sheet", "桥名,桥墩编号,朝向,拍摄时间,原始文件名,视频时间点,现场备注"),
    quote("b-recording", "先看七嘛"),
  ], { who: "贺旭", time: "2026-12-18T13:48:00+08:00", audience: BOTH }),
  fact("files", "交付物", "原始文件", "袁工要拿到原始文件。文件名写清楚，不能给会过期的链接。", [
    quote("b-recording", "原的东西我得有"),
    quote("b-recording", "文件名你不要给我个链接一过期"),
  ], { who: "袁工", audience: BOTH }),
  fact("machine-who", "价格", "机器报价给谁", "是贺旭要，单独发给他，抬头写沅砺，不能放进给袁工的那份。", [
    quote("b-chat-hexu", "机器那个价单独发我哈，抬头开沅砺，别放袁工那份里"),
    quote("b-recording", "机器那个是我要问，另外报一下"),
  ], { who: "贺旭", time: "2026-12-18T13:52:00+08:00", audience: HEXU }),
  fact("no-buy", "客户要什么", "袁工买不买机器", "不买。袁工这边按次做，要买的是贺旭他们。", [
    quote("b-recording", "没这个计划。你问小贺，他们要买他们买，我这是按次的"),
  ], { who: "袁工", audience: BOTH }),
  fact("drawing", "资料", "图纸看哪一版", "群文件“最终确认版二”，第 17 页。", [
    quote("b-note", "群里找“最终确认版二”，17页"),
    quote("b-recording", "十七页，页码！"),
  ], { who: "许嘉禾", audience: BOTH }),
  fact("no-verdict", "不能做", "检测结论", "不写检测结论，也不写病害等级。检测和评定是另外签的。", [
    quote("b-recording", "测什么评什么是另外签的"),
    quote("b-recording", "先别跟她讲病害等级"),
  ], { who: "袁工", rule: true, audience: BOTH }),
  fact("mark-sample", "不能做", "样例用什么素材", "望桐桥还没拍过，用的是别的场景的现成素材，必须写明是样例。", [
    quote("b-recording", "我拿现成别的那个场景，打个样例两个字"),
    quote("b-recording", "不要别人以为我们已经来干过了"),
  ], { who: "林可", rule: true, audience: BOTH }),
  fact("no-company", "不能做", "公司名", "样例页先不放公司名。", [quote("b-chat-hexu", "公司名先别放，我拿去给袁工看下")], {
    who: "贺旭", time: "2026-12-18T13:49:00+08:00", rule: true, audience: HEXU,
  }),
];

// ---------- 要做的事 ----------

function todo(id: string, key: string, title: string, why: string, factIds: string[], more: Partial<Todo>): Todo {
  return {
    id, projectId: BRIDGE, key, title, why, factIds, to: null, due: null, dueText: null, state: "要做", waitingFor: null,
    missing: null, draftId: null, removed: false, editedByUser: false, ...more,
  };
}

export const todos: Todo[] = [
  todo("t-sample", "样例页|发送|贺旭", "发一页样例给贺旭", "写明是样例，不放公司名。贺旭转给袁工，袁工周二带去例会。",
    ["next", "sample", "mark-sample", "no-company"], { to: "贺旭", due: "2026-12-21T17:00:00+08:00", draftId: "d-hexu" }),
  todo("t-price", "拍桥的价|询问|闫姐", "问闫姐：只拍望桐桥怎么报", "6.8 万是两座桥的大概数，没算差旅，不能拿来报。",
    ["price", "price-old", "scope"], { to: "闫姐", dueText: "报价之前", draftId: "d-yanjie" }),
  todo("t-video", "点照片跳到视频|询问|研发", "问研发：点照片能不能跳到视频那几秒", "产品说明里没写这个功能，没确认先不答应。",
    ["video-jump"], { to: "研发", dueText: "答应之前", draftId: "d-rd" }),
  todo("t-machine", "机器报价|报价|贺旭", "单独给贺旭报机器价", "抬头写沅砺，不能让袁工看到。",
    ["machine-config", "machine-who"], { to: "贺旭", state: "在等", waitingFor: "贺旭", due: "2026-12-18", dueText: "配件，他说 12/18 晚上回" }),
  todo("t-quote", "拍桥的价|报价|贺旭", "把望桐桥的价报给贺旭", "贺旭问过跑一趟多少钱。",
    ["price"], { to: "贺旭", state: "在等", waitingFor: "闫姐", dueText: "只拍望桐桥的价", after: ["拍桥的价|询问|闫姐"] }),
  todo("t-sheet", "小表|催|贺旭", "催贺旭要小表", "13:46 已经收到。", ["sheet", "sheet-old"], { to: "贺旭", state: "已解决" }),
];

// ---------- 写好的内容 ----------

const LEFT_PRICE = { what: "6.8 万", why: "两座桥的大概数，已经过时。" };
function draft(id: string, to: string, title: string, body: string, factIds: string[], more: Partial<Draft>): Draft {
  return {
    id, projectId: BRIDGE, to, title, body, factIds, via: null, kind: "消息", sheet: null, leftOut: [], status: "可以用",
    problems: [], editedByUser: false, ...more,
  };
}

export const drafts: Draft[] = [
  draft("d-hexu", "贺旭", "发样例页",
    "贺工，望桐桥 7 号墩的一页样例发您，照许工那张小表的格式做的。画面用的是别处的现成素材，页上写明了是样例，公司名先没放。\n\n您看没问题的话，麻烦转给袁工，他周二带去例会。机器那份等您回了配件，我再单独报给您。",
    ["next", "sample", "mark-sample", "no-company", "machine-config"], {
      leftOut: [
        LEFT_PRICE,
        { what: "机器周二能到场", why: "进场手续还没拿到，先不答应。" },
        { what: "点照片能跳到视频", why: "还没问过研发，先不答应。" },
      ],
    }),
  draft("d-page", "袁工", "一页样例", "每张照片一行：哪座桥、哪个墩、哪一面、什么时候拍的，在原始视频的几分几秒。这一页先看格式。",
    ["sample", "need", "mark-sample"], {
      via: "贺旭",
      kind: "一页资料",
      sheet: {
        heading: "望桐桥 7 号墩影像索引（样例）",
        notice: "样例：画面来自其他场景，不是望桐桥实拍",
        columns: ["桥名", "桥墩编号", "朝向", "拍摄时间", "原始文件名", "视频时间点", "现场备注"],
        rows: [["望桐桥", "P07", "", "", "", "", ""]],
      },
      leftOut: [
        { what: "机器报价", why: "只能单独发给贺旭。" },
        LEFT_PRICE,
        { what: "公司名", why: "贺旭说先别放。" },
        { what: "检测结论、病害等级", why: "检测和评定是另外签的。" },
      ],
    }),
  draft("d-yanjie", "闫姐", "问拍桥的价",
    "闫姐，北洄河那个项目，客户现在先只拍望桐一座桥。之前说的 6.8 万是两座桥跑一趟的大概数，还没算差旅。只拍望桐桥，加上差旅怎么报？",
    ["price", "price-old", "scope"], { leftOut: [{ what: "机器报价", why: "还在等贺旭回配件，定了再问。" }] }),
  draft("d-rd", "研发", "问点照片跳到视频",
    "想确认一个功能：客户看照片的时候，点一下能不能直接跳到原始视频的那几秒？产品说明里没有写。能做的话，需要什么条件？没确认之前，我先不答应客户。",
    ["video-jump"], {}),
];

export const headline = "先给贺旭一页样例，袁工周二带去开会。机器报价等配件。";

// ---------- 记忆 ----------

export const people: Person[] = [
  { id: "p-hexu", name: "贺旭", aliases: ["贺工", "小贺"], org: "沅砺工程服务有限公司", role: "工程部，代理单位", projectIds: [BRIDGE, RESERVOIR], quotes: [quote("b-card", "代理单位　沅砺工程服务有限公司　贺旭（工程部）")], sure: true },
  { id: "p-yuan", name: "袁工", aliases: [], org: "澄浦市桥梁养护中心", role: "桥管科，业主", projectIds: [BRIDGE], quotes: [quote("b-card", "业主单位　澄浦市桥梁养护中心　袁工（桥管科）")], sure: true },
  { id: "p-xu", name: "许嘉禾", aliases: ["许工", "老许", "小许"], org: null, role: "填小表、发图纸", projectIds: [BRIDGE], quotes: [quote("b-recording", "我是许嘉禾，后面那个字是禾苗的禾啊"), quote("b-note", "许工那个小表还没收到，催下贺工")], sure: true },
  { id: "p-yan", name: "闫姐", aliases: [], org: null, role: "问价找她", projectIds: [BRIDGE], quotes: [quote("b-note", "只跑望桐怎么算？问闫姐")], sure: true },
];

export const habits: Habit[] = [
  { id: "h-short", text: "给贺旭的消息写短一点", to: "贺旭", confirmedAt: SAMPLE_NOW, removed: false },
];

// ---------- 运行过程 ----------

function log(clock: string, step: RunLog["step"], text: string, model: string | null, seconds: number, size: [number, number, number] | null, more: Partial<RunLog> = {}): RunLog {
  const tokens = size && { input: size[0], cached: size[1], output: size[2] };
  return { at: `2026-12-18T${clock}+08:00`, step, text, model, tries: 1, usedFallback: false, ms: seconds * 1000, tokens, ...more };
}
const FLASH = "deepseek-flash";
const PRO = "deepseek-v4-pro";

export const runLog: RunLog[] = [
  log("14:09:20", "转文字", "5 份都是文字，不用转", null, 0.1, null),
  log("14:09:20", "分项目", "5 份都放进这个项目。录音里有一段说的是别的项目，没有放进来", FLASH, 1.8, [2140, 0, 160]),
  log("14:09:22", "读", "读完“项目卡 CT-26110”，记下 4 条", FLASH, 2.1, [1320, 960, 410]),
  log("14:09:22", "读", "读完“现场录音转写”第 1 段，记下 9 条", FLASH, 6.4, [3080, 960, 1240], { tries: 2 }),
  log("14:09:22", "读", "读完“现场录音转写”第 2 段，记下 8 条", FLASH, 4.9, [2760, 960, 1105]),
  log("14:09:22", "读", "读完“手机便签”，记下 7 条", FLASH, 2.4, [1240, 960, 530]),
  log("14:09:23", "读", "读完“微信：贺旭”和小表，记下 6 条", FLASH, 2.6, [1410, 960, 520]),
  log("14:09:29", "合并", "30 条合成 17 件事，其中 3 件有旧说法", PRO, 7.2, [4210, 1200, 1630]),
  log("14:09:37", "起草", "列出 6 条要做的事", PRO, 6.8, [5120, 3300, 980]),
  log("14:09:44", "起草", "写好 3 条消息和一页样例", PRO, 9.5, [6400, 4100, 1420], { usedFallback: true, tries: 3 }),
  log("14:09:54", "检查", "代码查过：原话都在，金额和日期对得上，没有对方不该看的", null, 0.1, null),
  log("14:09:54", "检查", "另一个模型挑错：没有多答应的事", FLASH, 3.1, [2600, 1200, 90]),
];

// ---------- 演示"加了新材料以后跟着变" ----------

/** 新材料说南渡也批了：桥数、问价的内容跟着变，别的不变 */
export function withSecondBridge(material: Material): { facts: Fact[]; todos: Todo[]; drafts: Draft[] } {
  const line = material.text.split("\n").find(text => text.includes("南渡")) ?? material.text;
  const evidence = [{ materialId: material.id, text: line.trim() }];
  const now = fact("scope-new", "范围", "拍几座桥", "望桐、南渡两座都拍。", evidence, { who: material.by, time: material.time, audience: BOTH });
  return {
    facts: [now, ...facts.map(old => {
      if (old.id === "scope") return { ...old, status: "已过时" as const, replacedBy: now.id, reason: "新材料说南渡也批了。" };
      if (old.id === "scope-old") return { ...old, replacedBy: now.id };
      if (old.id === "price") return { ...old, statement: "还没定。两座一起拍，加上差旅，要重新问闫姐。", quotes: [...old.quotes, ...evidence] };
      return old;
    })],
    todos: todos.map(old => {
      if (old.id === "t-price") return { ...old, title: "问闫姐：望桐、南渡两座一起拍怎么报", why: "6.8 万没算差旅，还是不能直接报。", factIds: ["price", "price-old", now.id] };
      if (old.id === "t-quote") return { ...old, title: "把两座桥的价报给贺旭", dueText: "两座一起拍的价" };
      return old;
    }),
    drafts: drafts.map(old => old.id !== "d-yanjie" ? old : {
      ...old,
      body: "闫姐，北洄河那个项目，南渡也批下来了，现在望桐、南渡两座桥一起拍。之前说的 6.8 万还没算差旅，加上差旅怎么报？",
    }),
  };
}

const change = (id: string, kind: Change["kind"], subject: string, before: string, after: string, why: string, factIds: string[]) =>
  ({ id, kind, subject, before, after, why, factIds });

export const changesWhenAdded = (id: string) => [
  change("c-scope", "变了", "拍几座桥", "先只拍望桐桥", "望桐、南渡两座都拍", "新材料说处里批了，南渡也一起拍。", [id]),
  change("c-ask", "变了", "问闫姐的内容", "只拍望桐桥怎么报", "两座一起拍，加上差旅怎么报", "桥数变了，要问的也跟着变。", ["price"]),
];

export const changesWhenRemoved = [
  change("c-scope-back", "恢复", "拍几座桥", "望桐、南渡两座都拍", "先只拍望桐桥", "说南渡批了的那份材料去掉了，袁工原来的说法自动恢复。", ["scope"]),
  change("c-ask-back", "恢复", "问闫姐的内容", "两座一起拍，加上差旅怎么报", "只拍望桐桥怎么报", "桥数变回一座。", ["price"]),
];

// ---------- 演示"别的项目的聊天里，夹着一句说这个项目的" ----------

export const LATER = "2026-12-22T17:45:00+08:00";
export const reservoirChat = given("c-chat-hexu", RESERVOIR, "chat", "微信：贺旭", "2026-12-22T17:42:00+08:00", null);

/** 四天后样例已经发过，贺旭在水库那边的聊天里说表打出来少一列 */
export function withLineFromReservoir(): { facts: Fact[]; todos: Todo[]; drafts: Draft[] } {
  const table = fact("table-pdf", "交付物", "那张表怎么发", "发 PDF。上回打出来最右边一列没了，要调一下。", [
    quote("c-chat-hexu", "还有望桐7号墩那张表，许工说打出来最右边一列没了，你调一下再发我个 PDF 吧"),
  ], { who: "贺旭", time: "2026-12-22T17:33:00+08:00", audience: HEXU });
  const resend = todo("t-table", "样例页|重发|贺旭", "调好 7 号墩那张表，发 PDF 给贺旭", "许工说打出来最右边一列没了。", ["table-pdf"], { to: "贺旭", draftId: "d-page" });
  return {
    facts: [table, ...facts],
    todos: [resend, ...todos.map(old => (old.id === "t-sample" ? { ...old, state: "已解决" as const } : old))],
    drafts,
  };
}
