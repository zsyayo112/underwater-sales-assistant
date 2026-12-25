// 全项目共用的数据格式。只有规划者能改；要加字段先提出来。
import { z } from "zod";

/** 时间一律写成带时区的北京时间，例如 2026-12-18T13:52:00+08:00；只知道日期就写 2026-12-15 */
export const Time = z.string();

// ---------- 项目和材料 ----------

export const Project = z.object({
  id: z.string(),
  name: z.string(),
  /** 销售系统里的编号，没有就是 null */
  code: z.string().nullable(),
});
export type Project = z.infer<typeof Project>;

export const MaterialKind = z.enum(["card", "recording", "note", "chat", "sheet", "image", "document", "other"]);
export type MaterialKind = z.infer<typeof MaterialKind>;

export const Material = z.object({
  id: z.string(),
  /** 还没分到哪个项目时是 null */
  projectId: z.string().nullable(),
  kind: MaterialKind,
  title: z.string(),
  /** 内容发生的时间，不是加进来的时间；不知道就是 null */
  time: Time.nullable(),
  /** 谁写的、谁发的；录音里有好几个人时是 null */
  by: z.string().nullable(),
  /** 原文。程序不改它，只有林可能改 */
  text: z.string(),
  /** given 题目给的；simulated 我们造的；user 使用时加的 */
  origin: z.enum(["given", "simulated", "user"]),
  /** 去掉只是打个记号，随时能恢复 */
  removed: z.boolean(),
  /** 每改一次加 1，用来发现"两个页面同时改" */
  version: z.number().int(),
  addedAt: Time,
});
export type Material = z.infer<typeof Material>;

// ---------- 记录（LLM Wiki） ----------

export const Topic = z.enum(["范围", "客户要什么", "交付物", "价格", "时间", "资料", "人员", "不能做", "其他"]);
export type Topic = z.infer<typeof Topic>;

export const FactStatus = z.enum(["有效", "已过时", "待确认"]);
export type FactStatus = z.infer<typeof FactStatus>;

/** 依据来自公司和产品说明（data/product.txt）时，materialId 写这个 */
export const PRODUCT_ID = "product";

/** 原话。text 必须能在那份材料里一字不差地找到 */
export const Quote = z.object({ materialId: z.string(), text: z.string() });
export type Quote = z.infer<typeof Quote>;

export const Fact = z.object({
  id: z.string(),
  projectId: z.string(),
  topic: Topic,
  /** 说的是哪件事，例如"拍几座桥""机器报价"。同一件事最多一条"有效" */
  subject: z.string(),
  statement: z.string(),
  status: FactStatus,
  /** true 表示不能做的，或者必须照做的，例如"不写检测结论""写明是样例"。起草时每次都带，不受条数限制 */
  rule: z.boolean(),
  /** 谁说的；听不出是谁就是 null，这种不能当有效结论 */
  who: z.string().nullable(),
  time: Time.nullable(),
  quotes: z.array(Quote).min(1),
  /** 能告诉谁，写人名。林可永远能看，不用写进来 */
  audience: z.array(z.string()),
  /** 被哪条记录取代 */
  replacedBy: z.string().nullable(),
  /** 为什么过时、为什么待确认，一句人能看懂的话 */
  reason: z.string().nullable(),
  /** 林可改过或确认过。旧材料不能盖掉它，新材料和它冲突时标"待确认" */
  confirmedByUser: z.boolean(),
});
export type Fact = z.infer<typeof Fact>;

// ---------- 待办和写好的内容 ----------

export const TodoState = z.enum(["要做", "在等", "已解决"]);
export type TodoState = z.infer<typeof TodoState>;

export const Todo = z.object({
  id: z.string(),
  projectId: z.string(),
  /** 事项|动作|对象，例如"样例页|发送|贺旭"。模型换了说法，也靠它认出是同一条 */
  key: z.string(),
  title: z.string(),
  /** 对谁做；自己做的事是 null */
  to: z.string().nullable(),
  due: Time.nullable(),
  /** 没有准确时间时用文字，例如"报价之前" */
  dueText: z.string().nullable(),
  state: TodoState,
  /** 在等谁；state 是"在等"时必填 */
  waitingFor: z.string().nullable(),
  /** 要等哪几条待办先有结果，写它们的 key，例如报价要等"价格|问|闫姐"。没有就不写 */
  after: z.array(z.string()).optional(),
  /** 前一步被去掉后，这一步缺什么。由接口按 after 现算，流程一律写 null */
  missing: z.string().nullable(),
  why: z.string(),
  factIds: z.array(z.string()),
  draftId: z.string().nullable(),
  /** 林可去掉的。再整理时不会自己冒出来 */
  removed: z.boolean(),
  /** 林可自己改过状态或文字，程序不能盖掉 */
  editedByUser: z.boolean(),
});
export type Todo = z.infer<typeof Todo>;

/** 一页样例这类带表格的内容 */
export const Sheet = z.object({
  heading: z.string(),
  /** 必须写明的话，例如"样例：画面来自其他场景，不是望桐桥实拍" */
  notice: z.string(),
  columns: z.array(z.string()),
  rows: z.array(z.array(z.string())),
});
export type Sheet = z.infer<typeof Sheet>;

export const Draft = z.object({
  id: z.string(),
  projectId: z.string(),
  /** 给谁看。检查时按这个人能看什么来查 */
  to: z.string(),
  /** 经谁转交，例如样例页是给袁工看的，先发给贺旭；直接发就是 null。转交的人也看得到，所以内容两个人都要能看 */
  via: z.string().nullable(),
  /** 和哪条消息一起发，写那条消息的 id，例如样例页和给贺旭的那条一起发。单独发的不写 */
  sendWith: z.string().optional(),
  kind: z.enum(["消息", "一页资料"]),
  title: z.string(),
  body: z.string(),
  sheet: Sheet.nullable(),
  /** 写的时候用到的记录 */
  factIds: z.array(z.string()),
  /** 故意没写进去的内容和原因，给林可看 */
  leftOut: z.array(z.object({ what: z.string(), why: z.string() })),
  /** "要林可看"表示重写 2 次还没通过检查 */
  status: z.enum(["可以用", "要林可看"]),
  /** 没通过检查的原因 */
  problems: z.array(z.string()),
  editedByUser: z.boolean(),
});
export type Draft = z.infer<typeof Draft>;

export const Change = z.object({
  id: z.string(),
  projectId: z.string(),
  runId: z.string(),
  at: Time,
  kind: z.enum(["新增", "变了", "撤掉", "恢复"]),
  /** 哪件事变了 */
  subject: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
  why: z.string(),
  factIds: z.array(z.string()),
});
export type Change = z.infer<typeof Change>;

// ---------- 记忆 ----------

export const Person = z.object({
  id: z.string(),
  name: z.string(),
  /** 别的叫法，例如贺工、小贺、贺总 */
  aliases: z.array(z.string()),
  org: z.string().nullable(),
  role: z.string().nullable(),
  projectIds: z.array(z.string()),
  quotes: z.array(Quote),
  /** 拿不准是不是同一个人时是 false */
  sure: z.boolean(),
});
export type Person = z.infer<typeof Person>;

export const Habit = z.object({
  id: z.string(),
  /** 例如"给贺旭的消息写短一点" */
  text: z.string(),
  /** 只对某个人生效；null 表示对谁都这样 */
  to: z.string().nullable(),
  /** 林可点"以后都这样"的时间。没点过的不存 */
  confirmedAt: Time,
  removed: z.boolean(),
});
export type Habit = z.infer<typeof Habit>;

export const ChatTurn = z.object({
  id: z.string(),
  projectId: z.string(),
  role: z.enum(["林可", "助手"]),
  text: z.string(),
  at: Time,
  quotes: z.array(Quote),
  /** 林可在聊天里说到新情况时，助手提议记成材料；她点了才存 */
  suggestMaterial: z.string().nullable(),
});
export type ChatTurn = z.infer<typeof ChatTurn>;

// ---------- 一次整理 ----------

export const RunStep = z.enum(["转文字", "分项目", "读", "合并", "起草", "检查"]);
export type RunStep = z.infer<typeof RunStep>;

export const RunState = z.enum(["排队", "在跑", "停了", "完成", "出错"]);
export type RunState = z.infer<typeof RunState>;

/** 收在"运行过程"里给懂技术的人看 */
export const RunLog = z.object({
  at: Time,
  step: RunStep.nullable(),
  text: z.string(),
  model: z.string().nullable(),
  /** 试了几次。1 表示一次就成；最后没成的，也记着试过几次 */
  tries: z.number().int(),
  /** 主模型不行，换了备用模型 */
  usedFallback: z.boolean(),
  ms: z.number().nullable(),
  tokens: z.object({ input: z.number(), cached: z.number(), output: z.number() }).nullable(),
});
export type RunLog = z.infer<typeof RunLog>;

export const RunView = z.object({
  id: z.string(),
  projectId: z.string(),
  state: RunState,
  step: RunStep.nullable(),
  done: z.number().int(),
  total: z.number().int(),
  /** 前面还有几个在排队 */
  ahead: z.number().int(),
  startedAt: Time.nullable(),
  finishedAt: Time.nullable(),
  error: z.string().nullable(),
  /** 没读成的材料和原因，其他照常 */
  failed: z.array(z.object({ materialId: z.string(), reason: z.string() })),
  log: z.array(RunLog),
});
export type RunView = z.infer<typeof RunView>;
