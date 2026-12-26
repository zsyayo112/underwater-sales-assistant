// 网页和后端之间的接口。访客编号放在 cookie 里，不出现在网址和请求内容里。
// 只用 GET 和 POST：线上的魔搭网关会拦下 PATCH、PUT、DELETE，回 403，请求到不了我们这里。
import { z } from "zod";
import { Change, ChatTurn, Draft, Fact, Habit, Material, MaterialKind, Person, Project, RunView, Sheet, Todo } from "./types";

/**
 * 线上，我们的页面是嵌在魔搭的页面里显示的，有些手机浏览器在这种情况下不肯存 cookie。
 * 所以每次回应都在这个头里带上访客编号，网页记下来，以后每次请求再用同一个头带回去。
 */
export const VISITOR_HEADER = "x-visitor";
/** 现在开着哪个项目。每次请求都带上，后端照它找到东西放在哪：示例有三场拜访，一场一份 */
export const PROJECT_HEADER = "x-project";

/** 一次提问做到哪了。怎么用见下面的 Ask */
export const AskView = z.object({
  id: z.string(),
  projectId: z.string(),
  question: z.string(),
  state: z.enum(["在答", "答好了", "没答成"]),
  /** 查过什么、各找到几条，按先后。words 是模型写的查询词，给她看之前不用再加工；页面只显示最后一条 */
  looked: z.array(z.object({ words: z.string(), found: z.number().int() })),
  /** 写出来的没过检查，正在改 */
  fixing: z.boolean(),
  /** 没答成时给她看的话，不能有技术词 */
  error: z.string().nullable(),
  /** 没答成以后，原样再问一次有没有用。次数、费用到了上限就没用 */
  canRetry: z.boolean(),
});
export type AskView = z.infer<typeof AskView>;

/** GET /api/state?project=项目编号 → 整个页面要用的数据 */
export const PageState = z.object({
  now: z.string(),
  /** 演示时把"现在"拨过；false 表示用真实时间 */
  nowIsSet: z.boolean(),
  pretendPrimaryDown: z.boolean(),
  /** 能打开的全部项目：三场示例，和他自己建的 */
  projects: z.array(Project),
  projectId: z.string(),
  headline: z.string().nullable(),
  todos: z.array(Todo),
  drafts: z.array(Draft),
  facts: z.array(Fact),
  /** 这个项目的、还没分到项目的（projectId 是 null），和别的项目里被这个项目引用了原话的 */
  materials: z.array(Material),
  /** 公司和产品说明的原文。依据的 materialId 是 "product" 时显示它 */
  product: z.string(),
  changes: z.array(Change),
  people: z.array(Person),
  habits: z.array(Habit),
  chat: z.array(ChatTurn),
  /** 这个项目里正在答的那一句，或者没答成、她还没处理的那一句。答好了的在 chat 里 */
  asking: AskView.nullable(),
  run: RunView.nullable(),
  lastRunAt: z.string().nullable(),
  isSample: z.boolean(),
  /** 材料改过、加过、去掉过，习惯记过、去掉过，或者结论改过，但还没重新整理 */
  isStale: z.boolean(),
});
export type PageState = z.infer<typeof PageState>;

/** 出错时统一返回这个，message 直接给林可看，不能有技术词 */
export const ApiError = z.object({
  code: z.enum(["conflict", "too_many", "not_found", "bad_input", "models_down", "server"]),
  message: z.string(),
  /** code 是 conflict 时，别处刚改过的那一份 */
  current: Material.optional(),
});
export type ApiError = z.infer<typeof ApiError>;

/** POST /api/projects → Project。评审可以新建一个空项目，放进自己的材料 */
export const AddProject = z.object({ name: z.string().trim().min(1).max(50), code: z.string().trim().max(30).nullable() });
export type AddProject = z.infer<typeof AddProject>;

/** POST /api/projects/[id] → Project，删完该打开的那个：和它放在一起的那场示例。只能删自己建的，示例项目不能删 */
export const RemoveProject = z.object({ removed: z.literal(true) });
export type RemoveProject = z.infer<typeof RemoveProject>;

/** POST /api/materials → Material */
export const AddMaterial = z.object({
  /** null 表示让助手自己分项目 */
  projectId: z.string().nullable(),
  kind: MaterialKind,
  title: z.string().trim().min(1).max(100),
  time: z.string().nullable(),
  by: z.string().max(50).nullable(),
  text: z.string().trim().min(1).max(60_000),
});
export type AddMaterial = z.infer<typeof AddMaterial>;

/** POST /api/materials/[id] → Material；version 对不上返回 409 conflict */
export const EditMaterial = z.object({
  version: z.number().int(),
  patch: AddMaterial.partial().extend({ removed: z.boolean().optional() }),
});
export type EditMaterial = z.infer<typeof EditMaterial>;

/** POST /api/upload，表单字段 file（docx、xlsx、csv、txt、png、jpg）→ 转出来的文字，林可看过再加 */
export const UploadResult = z.object({ kind: MaterialKind, title: z.string(), text: z.string() });
export type UploadResult = z.infer<typeof UploadResult>;

/** POST /api/runs → 开始整理；同样的材料已经在跑就返回那一个 */
export const StartRun = z.object({ projectId: z.string() });
export type StartRun = z.infer<typeof StartRun>;
export const StartRunResult = z.object({ run: RunView, reused: z.boolean() });
export type StartRunResult = z.infer<typeof StartRunResult>;

/** GET /api/runs/[id] → RunView；POST /api/runs/[id] 停止或接着跑 → RunView */
export const RunAction = z.object({ action: z.enum(["stop", "resume"]) });
export type RunAction = z.infer<typeof RunAction>;

/** POST /api/facts/[id] → Fact */
export const EditFact = z.object({ statement: z.string().trim().min(1).max(500), status: Fact.shape.status }).partial();
export type EditFact = z.infer<typeof EditFact>;

/** POST /api/todos/[id] → Todo */
export const EditTodo = z.object({ title: z.string().trim().min(1).max(200), state: Todo.shape.state, removed: z.boolean(), missing: z.string().max(200).nullable() }).partial();
export type EditTodo = z.infer<typeof EditTodo>;

/** POST /api/drafts/[id] → Draft */
export const EditDraft = z.object({ title: z.string().max(100), body: z.string().max(5_000), sheet: Sheet.nullable() }).partial();
export type EditDraft = z.infer<typeof EditDraft>;

/**
 * 提问。一问要等 5 到 20 秒，所以和整理一样：先登记，马上返回，网页每秒来问一次进度。
 * 手机锁屏、断网、刷新都接得上；回答存了、页面却以为没问成的事也就没有了。
 *
 * POST /api/ask → AskView，马上返回。
 *   - id 由网页生成。同一个 id 再发一遍（回来的路上断了，网页重发），返回原来那一个，不重答、不扣次数。
 *   - 这个项目里上一句还在答，又来了另一句：429 too_many。
 *   - 次数、当天的费用到了上限，项目找不到：当场就回错误，和以前一样。
 * GET  /api/ask/[id] → AskView。找不到（服务重启过）是 404 not_found，网页把字还给她。
 * POST /api/ask/[id]  AskAction → {}。停下正在答的，或者收起没答成的那句。之后 PageState.asking 是 null。
 *
 * 答好了才把一问一答存进对话，这条规矩不变。没答成、停了的，什么都不存。
 */
export const Ask = z.object({ id: z.uuid(), projectId: z.string(), question: z.string().trim().min(1).max(1_000) });
export type Ask = z.infer<typeof Ask>;

export const AskAction = z.object({ action: z.literal("stop") });
export type AskAction = z.infer<typeof AskAction>;

/** POST /api/chat/[id] → ChatTurn。现在只有一种改法：助手提议“记成材料”，她点了“不用记” */
export const EditChatTurn = z.object({ suggestMaterial: z.null() });
export type EditChatTurn = z.infer<typeof EditChatTurn>;

/** POST /api/habits → Habit；POST /api/habits/[id] 去掉或恢复 → Habit */
export const AddHabit = z.object({ text: z.string().trim().min(1).max(200), to: z.string().nullable() });
export type AddHabit = z.infer<typeof AddHabit>;
export const EditHabit = z.object({ removed: z.boolean() });
export type EditHabit = z.infer<typeof EditHabit>;

/** POST /api/people/[id] → Person */
export const EditPerson = z.object({ name: z.string().max(50), aliases: z.array(z.string().max(50)).max(10), org: z.string().max(100).nullable(), role: z.string().max(100).nullable() }).partial();
export type EditPerson = z.infer<typeof EditPerson>;

/** POST /api/settings → PageState 里对应的几项 */
export const EditSettings = z.object({ now: z.string().nullable(), pretendPrimaryDown: z.boolean() }).partial();
export type EditSettings = z.infer<typeof EditSettings>;

/** POST /api/reset → 清空现在这一场里自己加的、改的，回到示例。另外两场不动 */
