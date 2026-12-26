// 各部分之间怎么对接。只有规划者能改；觉得不合适先提出来，不要自己绕开。
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { z } from "zod";
import type { Change, ChatTurn, Draft, Fact, Habit, Material, Person, Project, Quote, RunLog, RunStep, RunView, Todo } from "./types";

// ---------- 模型闸口：src/agent/model.ts ----------

export type ModelUse = "看图" | "分项目" | "读" | "合并" | "起草" | "挑错" | "回答" | "摘要";

/** 谁在用模型。闸口按访客限流，并把每次请求记进"运行过程" */
export interface Caller {
  visitorId: string;
  /** 页面上的"假装主模型出错"开关 */
  pretendPrimaryDown: boolean;
  signal?: AbortSignal;
  /** 提问用：点了停，已经发出去的那一次也马上断开。整理不设，它要把回来的结果存下 */
  cutOnStop?: boolean;
  log?(entry: RunLog): void;
}

export interface JsonRequest<T> {
  use: ModelUse;
  /** 固定不变的内容放这里，也放在最前面，DeepSeek 会按缓存价算 */
  system: string;
  user: string;
  images?: { mime: string; base64: string }[];
  schema: z.ZodType<T>;
  /** 最多写多长（token）。模型偶尔会失控，一直吐空格吐到头，不管着它，一次就是两毛钱 */
  longest?: number;
}

/** 所有模型请求都从这里过：全站最多同时 100 个，一个访客最多 20 个 */
export interface ModelGate {
  /** 返回前已经按 schema 查过。空回答、格式不对、超时、429、5xx 都在里面重试，再不行换备用模型 */
  json<T>(req: JsonRequest<T>, caller: Caller): Promise<T>;
  /** 给 createAgent 用。同样过闸口、会重试 */
  chat(use: ModelUse, caller: Caller, longest?: number): { primary: BaseChatModel; backup: BaseChatModel };
}

/** 主模型和备用模型都用不了 */
export class ModelsDownError extends Error {
  override name = "ModelsDownError";
}

/** 林可点了停止。已经发出去的请求做完并存好之后才抛 */
export class StoppedError extends Error {
  override name = "StoppedError";
}

// ---------- 整理一次：src/agent/graph.ts ----------

export interface PipelineInput {
  runId: string;
  visitorId: string;
  /** 这次整理哪个项目 */
  projectId: string;
  /** 页面上的"现在"，可以往后拨 */
  now: string;
  projects: Project[];
  /** 这个访客所有没去掉的材料，包括别的项目的和还没分到项目的 */
  materials: Material[];
  /** 公司和产品说明，data/product.txt */
  product: string;
  /** 上一次的结果，只用来保留林可的改动、算出这次变了什么 */
  previous: { facts: Fact[]; todos: Todo[]; drafts: Draft[] };
  people: Person[];
  habits: Habit[];
  /** 页面上的"假装主模型出错"开关。打开以后要重新做一遍，不能用平时存过的小块，不然看不到备用模型起作用 */
  pretendPrimaryDown: boolean;
}

export interface PipelineHooks {
  /** 停止后不再开始新的一块；在途的等它做完 */
  signal: AbortSignal;
  /**
   * 每一小块只做一次：key 由内容算出来，存过就直接返回存的，没存过才调 make。
   * 停止、断电、去掉再恢复，都靠它接上。
   */
  once<T>(key: string, make: () => Promise<T>): Promise<T>;
  progress(p: { step: RunStep; done: number; total: number }): void;
  log(entry: RunLog): void;
}

export interface PipelineResult {
  /** 页面最上面那一两句话 */
  headline: string;
  /** 只写分得出来的；哪个项目都不像的不写，页面会标"还没分到项目" */
  assigned: { materialId: string; projectId: string }[];
  facts: Fact[];
  todos: Todo[];
  drafts: Draft[];
  people: Person[];
  changes: Change[];
  failed: { materialId: string; reason: string }[];
}

export type RunPipeline = (input: PipelineInput, hooks: PipelineHooks, gate: ModelGate) => Promise<PipelineResult>;

// ---------- 查资料：起草和回答共用 ----------

export interface MaterialHit {
  materialId: string;
  title: string;
  time: string | null;
  /** 命中的那一段原文，一字不改 */
  text: string;
}

/**
 * 建的时候就锁定项目和收件人，模型改不了。
 * to 不是林可时，只查得到 audience 里有这个人的记录，原文也只给这些记录引用的那几句。
 */
export interface Lookup {
  facts(query: string): Fact[];
  materials(query: string): MaterialHit[];
  product(query: string): string[];
}

// ---------- 回答提问：src/agent/answer.ts ----------

export interface AnswerInput {
  question: string;
  now: string;
  lookup: Lookup;
  /** 最近 10 轮原样带上 */
  recent: ChatTurn[];
  /** 更早的对话压成的摘要，不含金额和日期 */
  summary: string | null;
  /** 这个项目没去掉的待办。不给就不带：聊天里问“现在在等谁”，要看得到 */
  todos?: Todo[];
  /** 做到哪了，给页面显示用。不给就不报。只报查了什么、几条、是不是在改，模型写的回答一个字都不从这里出去 */
  tell?(progress: AnswerProgress): void;
}

export type AnswerProgress = { looked: { words: string; found: number } } | { fixing: true };

export interface AnswerResult {
  text: string;
  quotes: Quote[];
  /** 林可说到了资料库里没有的新情况，建议记成新材料；没有就是 null */
  suggestMaterial: string | null;
}

export type Answer = (input: AnswerInput, gate: ModelGate, caller: Caller) => Promise<AnswerResult>;
export type Summarize = (older: ChatTurn[], before: string | null, gate: ModelGate, caller: Caller) => Promise<string>;
export type ImageToText = (image: { mime: string; base64: string }, gate: ModelGate, caller: Caller) => Promise<string>;

// ---------- 资料库：src/store/db.ts ----------

export interface VisitorSettings {
  /** 演示用的"现在"。null 表示用真实时间 */
  now: string | null;
  pretendPrimaryDown: boolean;
}

export interface Knowledge {
  headline: string | null;
  facts: Fact[];
  todos: Todo[];
  drafts: Draft[];
  /** 最近一次整理的变化 */
  changes: Change[];
  lastRunAt: string | null;
  /** 现在显示的是预先跑好的示例结果 */
  isSample: boolean;
  /**
   * 结果是不是旧了：上次整理开始以后，材料加过、改过、去掉过、恢复过，习惯记过、去掉过，或者林可改过结论。
   * 勾掉待办、改消息、拨时间都不算。从没整理过的，有材料就是 true。
   */
  isStale: boolean;
}

export type NewMaterial = Pick<Material, "projectId" | "kind" | "title" | "time" | "by" | "text" | "origin">;

/** 别处已经改过。current 是现在的内容，页面让林可选留哪一份 */
export class ConflictError extends Error {
  override name = "ConflictError";
  constructor(readonly current: Material) {
    super("这份材料刚在别处改过");
  }
}

/** 所有方法都按访客隔开。同步方法，node:sqlite 本身就是同步的 */
export interface Store {
  /** 第一次来的访客，放进示例材料和预先跑好的结果 */
  openVisitor(visitorId: string): { isNew: boolean };
  /** 示例回到刚打开时的样子：加的、改的、聊的、记的习惯都不留。他自己建的项目是另一件事，留着，只是"现在"回到真实时间 */
  resetVisitor(visitorId: string): void;
  /** 删掉多少天没来的访客，返回删了几个 */
  dropOldVisitors(days: number): number;
  /** 写了 projectId，而且是他自己建的项目，"现在"就是那个项目自己的，没拨过是 null；别的设置都是一份 */
  settings(visitorId: string, projectId?: string): VisitorSettings;
  saveSettings(visitorId: string, patch: Partial<VisitorSettings>, projectId?: string): VisitorSettings;

  projects(visitorId: string): Project[];
  /**
   * 他能打开的全部项目，和每个项目放在哪间屋子。示例有三场拜访，一场一间，见 seed.ts；
   * 他自己建的，在建的时候正看着的那间。别的方法要的 visitorId，都给屋子的名字
   */
  everyProject(visitorId: string): { room: string; project: Project }[];
  addProject(visitorId: string, project: Project): void;
  /** 删掉他自己建的一个项目，和里面的一切，不能恢复。示例项目不能删，返回 false */
  removeProject(visitorId: string, projectId: string): boolean;

  materials(visitorId: string, opts?: { projectId?: string; includeRemoved?: boolean }): Material[];
  addMaterial(visitorId: string, material: NewMaterial): Material;
  /** version 对不上就抛 ConflictError */
  editMaterial(visitorId: string, id: string, version: number, patch: Partial<Omit<NewMaterial, "origin">>): Material;
  setMaterialRemoved(visitorId: string, id: string, removed: boolean): Material;

  knowledge(visitorId: string, projectId: string): Knowledge;
  /** 一次整理的结果，一个事务里全部存好 */
  saveResult(visitorId: string, projectId: string, runId: string, result: PipelineResult): void;
  /** 林可改结论：标成她确认过，以她为准 */
  editFact(visitorId: string, id: string, patch: Partial<Pick<Fact, "statement" | "status" | "audience">>): Fact;
  editTodo(visitorId: string, id: string, patch: Partial<Pick<Todo, "title" | "state" | "removed" | "missing">>): Todo;
  editDraft(visitorId: string, id: string, patch: Partial<Pick<Draft, "title" | "body" | "sheet">>): Draft;

  people(visitorId: string): Person[];
  editPerson(visitorId: string, id: string, patch: Partial<Pick<Person, "name" | "aliases" | "org" | "role" | "sure">>): Person;
  habits(visitorId: string): Habit[];
  /** 只在林可点了"以后都这样"之后才调 */
  addHabit(visitorId: string, habit: Pick<Habit, "text" | "to">): Habit;
  setHabitRemoved(visitorId: string, id: string, removed: boolean): Habit;

  chat(visitorId: string, projectId: string): { turns: ChatTurn[]; summary: string | null; summarizedUpTo: string | null };
  /** 一问一答一起存：要么两句都在，要么一句都没有 */
  addChatPair(visitorId: string, question: Omit<ChatTurn, "id">, reply: Omit<ChatTurn, "id">): [ChatTurn, ChatTurn];
  /** 只能改"记成材料"的提议。不算她改过结论，不会让整理的结果变旧 */
  editChatTurn(visitorId: string, id: string, patch: Pick<ChatTurn, "suggestMaterial">): ChatTurn;
  saveChatSummary(visitorId: string, projectId: string, summary: string, upToTurnId: string): void;

  lookup(visitorId: string, opts: { projectId: string; to: string }): Lookup;

  /** 今天还能整理几次、问几次。到了上限就只看示例结果。count 传 0 表示只看不扣 */
  takeQuota(visitorId: string, what: "整理" | "提问", count?: 0 | 1): { ok: boolean; left: number; message: string | null };
  /** 全站今天的花费。带 yuan 是记下刚花了多少元，不带是问还能不能花：能就返回 null，不能就返回给使用者看的一句话 */
  spend(yuan?: number): string | null;
}

// ---------- 任务排队：src/store/queue.ts ----------

export interface Job {
  runId: string;
  visitorId: string;
  projectId: string;
  hooks: PipelineHooks;
}

export interface Queue {
  /** 同样的材料已经在跑或在排队，就返回那一个。已经有 200 个在排队，就不再收，返回 full */
  enqueue(visitorId: string, projectId: string): { run: RunView; reused: boolean } | { full: true; waiting: number };
  /** 停掉这一次，连同这个项目还在排队、在跑的别的几次：页面上只看得到最后一次，点一下就该全停 */
  stop(visitorId: string, runId: string): RunView;
  resume(visitorId: string, runId: string): RunView;
  get(visitorId: string, runId: string): RunView | null;
  latest(visitorId: string, projectId: string): RunView | null;
  /**
   * 开始干活，先接手没人管的任务。work 正常返回就算完成；抛 StoppedError 算停了；抛别的算出错。
   * 返回的函数用来优雅停止：不接新任务，等在途的存好。
   */
  start(work: (job: Job) => Promise<void>): () => Promise<void>;
}
