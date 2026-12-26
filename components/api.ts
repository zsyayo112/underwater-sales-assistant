// 网页和后端之间的请求，照 src/shared/api.ts 写。演示用的假后端在 demo.ts，两边长得一样。
import type {
  AddHabit, AddMaterial, AddProject, ApiError, Ask, AskView, EditDraft, EditFact, EditHabit, EditMaterial, EditPerson, EditSettings, EditTodo,
  PageState, RunAction, StartRunResult, UploadResult,
} from "@/src/shared/api";
import type { ChatTurn, Draft, Fact, Habit, Material, Person, Project, RunView, Todo } from "@/src/shared/types";
import { keep, recall } from "./saved";
import { PROJECT_HEADER, VISITOR_HEADER } from "./shared-names";

export interface Backend {
  /** 第一次打开还不知道有哪些项目，传 null，由后端挑一个 */
  load(projectId: string | null): Promise<PageState>;
  addProject(input: AddProject): Promise<Project>;
  /** 只能删自己建的。返回接下来该打开的那个 */
  removeProject(id: string): Promise<Project>;
  addMaterial(input: AddMaterial): Promise<Material>;
  editMaterial(id: string, input: EditMaterial): Promise<Material>;
  upload(file: File): Promise<UploadResult>;
  startRun(projectId: string): Promise<StartRunResult>;
  getRun(id: string): Promise<RunView>;
  actOnRun(id: string, action: RunAction["action"]): Promise<RunView>;
  editFact(id: string, patch: EditFact): Promise<Fact>;
  editTodo(id: string, patch: EditTodo): Promise<Todo>;
  editDraft(id: string, patch: EditDraft): Promise<Draft>;
  /** 登记一句提问，马上返回。同一个编号再发一遍不会重答，所以没等到回音可以放心重发 */
  ask(input: Ask): Promise<AskView>;
  // 下面三个都要写明是哪个项目的：问完可能已经换到别的项目去了
  getAsk(projectId: string, id: string): Promise<AskView>;
  stopAsk(projectId: string, id: string): Promise<unknown>;
  /** 助手提议记成材料，她点了"不用记" */
  dropSuggestion(projectId: string, turnId: string): Promise<ChatTurn>;
  addHabit(input: AddHabit): Promise<Habit>;
  editHabit(id: string, patch: EditHabit): Promise<Habit>;
  editPerson(id: string, patch: EditPerson): Promise<Person>;
  editSettings(patch: EditSettings): Promise<unknown>;
  reset(): Promise<unknown>;
}

/** message 直接给林可看 */
export class RequestError extends Error {
  constructor(readonly code: ApiError["code"] | "offline", message: string, readonly current?: Material) {
    super(message);
  }
}

export const isOffline = (error: unknown) => error instanceof RequestError && error.code === "offline";

export const messageOf = (error: unknown) => (error instanceof RequestError ? error.message : "出了点问题，刚才那一下没成功，再试一次。");

/** 平时靠 cookie 认人。嵌在别的网站里时，有的手机浏览器不肯存 cookie，所以每次都把访客编号带上 */
async function send(method: string, path: string, body?: object, longest?: number): Promise<Response> {
  const isForm = body instanceof FormData;
  const headers = new Headers(body && !isForm ? { "content-type": "application/json" } : undefined);
  const visitor = recall("visitor");
  const project = recall("project");
  if (visitor) headers.set(VISITOR_HEADER, visitor);
  if (project) headers.set(PROJECT_HEADER, project);
  const signal = longest ? AbortSignal.timeout(longest) : undefined;
  const response = await fetch(path, { method, headers, body: isForm ? body : body && JSON.stringify(body), cache: "no-store", signal });
  const told = response.headers.get(VISITOR_HEADER);
  if (told && told !== visitor) keep("visitor", told);
  return response;
}

let line: Promise<unknown> = Promise.resolve();
/** 还没有编号时一个一个来：前一个回来了，后一个才知道自己是谁。一起发出去会变成两个访客 */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = line.then(work);
  line = mine.catch(() => {});
  return mine;
}

/** longest 是最多等多久，不给就一直等 */
async function request<T>(method: string, path: string, body?: object, longest?: number): Promise<T> {
  const go = () => send(method, path, body, longest);
  let response: Response;
  try {
    response = await (recall("visitor") ? go() : inTurn(go));
  } catch {
    throw new RequestError("offline", "网络断了，连上以后再试一次。");
  }
  const data: unknown = await response.json().catch(() => null);
  if (response.ok) return data as T;
  const error = data as Partial<ApiError> | null;
  throw new RequestError(error?.code ?? "server", error?.message ?? "服务器出了点问题，过一会儿再试。", error?.current);
}

/** 问一次进度最多等这么久。手机锁屏再打开，原来的请求可能一直没有下文，要能放下它重新问 */
const ASK_WAIT = 10_000;
/** 取整页最多等这么久 */
const PAGE_WAIT = 30_000;
/** 后端照网址里的项目去找东西放在哪。不写的话，它会按浏览器里现在开着的项目找 */
const inProject = (path: string, projectId: string) => `${path}?project=${encodeURIComponent(projectId)}`;

const at = (path: string, id: string) => `/api/${path}/${encodeURIComponent(id)}`;

export const realBackend: Backend = {
  load: projectId => request("GET", projectId ? inProject("/api/state", projectId) : "/api/state", undefined, PAGE_WAIT),
  addProject: input => request("POST", "/api/projects", input),
  removeProject: id => request("POST", at("projects", id), { removed: true }),
  addMaterial: input => request("POST", "/api/materials", input),
  editMaterial: (id, input) => request("POST", at("materials", id), input),
  upload(file) {
    const form = new FormData();
    form.append("file", file);
    return request("POST", "/api/upload", form);
  },
  startRun: projectId => request("POST", "/api/runs", { projectId }),
  getRun: id => request("GET", at("runs", id)),
  actOnRun: (id, action) => request("POST", at("runs", id), { action }),
  editFact: (id, patch) => request("POST", at("facts", id), patch),
  editTodo: (id, patch) => request("POST", at("todos", id), patch),
  editDraft: (id, patch) => request("POST", at("drafts", id), patch),
  ask: input => request("POST", inProject("/api/ask", input.projectId), input, ASK_WAIT),
  getAsk: (projectId, id) => request("GET", inProject(at("ask", id), projectId), undefined, ASK_WAIT),
  stopAsk: (projectId, id) => request("POST", inProject(at("ask", id), projectId), { action: "stop" }, ASK_WAIT),
  dropSuggestion: (projectId, turnId) => request("POST", inProject(at("chat", turnId), projectId), { suggestMaterial: null }),
  addHabit: input => request("POST", "/api/habits", input),
  editHabit: (id, patch) => request("POST", at("habits", id), patch),
  editPerson: (id, patch) => request("POST", at("people", id), patch),
  editSettings: patch => request("POST", "/api/settings", patch),
  reset: () => request("POST", "/api/reset"),
};
