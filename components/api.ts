// 网页和后端之间的请求，照 src/shared/api.ts 写。演示用的假后端在 demo.ts，两边长得一样。
import type {
  AddHabit, AddMaterial, AddProject, ApiError, Ask, EditDraft, EditFact, EditHabit, EditMaterial, EditPerson, EditSettings, EditTodo,
  PageState, RunAction, StartRunResult, UploadResult,
} from "@/src/shared/api";
import type { ChatTurn, Draft, Fact, Habit, Material, Person, Project, RunView, Todo } from "@/src/shared/types";
import { keep, recall } from "./saved";
import { PROJECT_HEADER, VISITOR_HEADER } from "./shared-names";

export interface Backend {
  /** 第一次打开还不知道有哪些项目，传 null，由后端挑一个 */
  load(projectId: string | null): Promise<PageState>;
  addProject(input: AddProject): Promise<Project>;
  addMaterial(input: AddMaterial): Promise<Material>;
  editMaterial(id: string, input: EditMaterial): Promise<Material>;
  upload(file: File): Promise<UploadResult>;
  startRun(projectId: string): Promise<StartRunResult>;
  getRun(id: string): Promise<RunView>;
  actOnRun(id: string, action: RunAction["action"]): Promise<RunView>;
  editFact(id: string, patch: EditFact): Promise<Fact>;
  editTodo(id: string, patch: EditTodo): Promise<Todo>;
  editDraft(id: string, patch: EditDraft): Promise<Draft>;
  ask(input: Ask): Promise<ChatTurn>;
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

export const messageOf = (error: unknown) => (error instanceof RequestError ? error.message : "出了点问题，刚才那一下没成功，再试一次。");

/** 平时靠 cookie 认人。嵌在别的网站里时，有的手机浏览器不肯存 cookie，所以每次都把访客编号带上 */
async function send(method: string, path: string, body?: object): Promise<Response> {
  const isForm = body instanceof FormData;
  const headers = new Headers(body && !isForm ? { "content-type": "application/json" } : undefined);
  const visitor = recall("visitor");
  const project = recall("project");
  if (visitor) headers.set(VISITOR_HEADER, visitor);
  if (project) headers.set(PROJECT_HEADER, project);
  const response = await fetch(path, { method, headers, body: isForm ? body : body && JSON.stringify(body), cache: "no-store" });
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

async function request<T>(method: string, path: string, body?: object): Promise<T> {
  const go = () => send(method, path, body);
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

const at = (path: string, id: string) => `/api/${path}/${encodeURIComponent(id)}`;

export const realBackend: Backend = {
  load: projectId => request("GET", projectId ? `/api/state?project=${encodeURIComponent(projectId)}` : "/api/state"),
  addProject: input => request("POST", "/api/projects", input),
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
  ask: input => request("POST", "/api/ask", input),
  addHabit: input => request("POST", "/api/habits", input),
  editHabit: (id, patch) => request("POST", at("habits", id), patch),
  editPerson: (id, patch) => request("POST", at("people", id), patch),
  editSettings: patch => request("POST", "/api/settings", patch),
  reset: () => request("POST", "/api/reset"),
};
