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
  run: RunView.nullable(),
  lastRunAt: z.string().nullable(),
  isSample: z.boolean(),
  /** 材料改过、加过、去掉过，但还没重新整理 */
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

/** POST /api/ask → 助手的回答；林可的那句也会存进对话 */
export const Ask = z.object({ projectId: z.string(), question: z.string().trim().min(1).max(1_000) });
export type Ask = z.infer<typeof Ask>;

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
