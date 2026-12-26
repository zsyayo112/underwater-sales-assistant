// 测试用：假装一个浏览器，直接调接口。正式代码不用它。
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { POST as actOnAsk } from "@/app/api/ask/[id]/route";
import { POST as ask } from "@/app/api/ask/route";
import { GET as getState } from "@/app/api/state/route";
import { type PageState, VISITOR_HEADER } from "../shared/api";
import type { Answer, AnswerInput, AnswerResult, Caller, ModelGate } from "../shared/contracts";
import { openStore } from "../store/db";
import { openQueue } from "../store/queue";
import { tempFolder } from "../store/testing";
import { useAssistant } from "./assistant";

const HOME = "http://localhost:3000";
type Handler = (request: NextRequest, context: { params: Promise<any> }) => Promise<Response>;
export interface Options { method?: string; body?: unknown; id?: string; headers?: Record<string, string>; query?: string }

type Browser = ReturnType<typeof browser>;

/** 一个浏览器：记住 cookie，带着它再来 */
export function browser() {
  let cookie = "";
  return async (handler: Handler, { method = "GET", body, id = "", headers = {}, query = "" }: Options = {}) => {
    const request = new NextRequest(`${HOME}/api${query}`, {
      method, headers: { ...(cookie && { cookie }), ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const response = await handler(request, { params: Promise.resolve({ id }) });
    const set = response.headers.get("set-cookie") ?? "";
    cookie = set.split(";")[0]!;
    return { status: response.status, data: await response.json() as any, set, visitor: response.headers.get(VISITOR_HEADER)! };
  };
}

export const post = (body: unknown, more: Options = {}): Options => ({ method: "POST", body, ...more });

/** 一个空的后端：临时数据库，不带模型。changed 是通知备份的那一下 */
export function emptyBackend(changed: () => void) {
  const folder = tempFolder();
  const store = openStore(folder.file("test.db"));
  const queue = openQueue(folder.file("test.db"));
  useAssistant({ store, queue, gate: {} as ModelGate, product: "", copies: { changed, close: async () => {} } });
  return { store, queue, close() { store.close(); queue.close(); folder.remove(); } };
}

export const at = (project: string): Options => ({ query: `?project=${project}` });
/** 问一句 */
export const say = (lin: Browser, question: string, { id = randomUUID() as string, project = "bridge" } = {}) => lin(ask, post({ id, projectId: project, question }, at(project)));
export const stop = (lin: Browser, id: string) => lin(actOnAsk, post({ action: "stop" }, { id }));
export const page = async (lin: Browser, project = "bridge") => (await lin(getState, at(project))).data as PageState;
/** 对话里现在有哪几句 */
export const talk = async (lin: Browser, project = "bridge") => (await page(lin, project)).chat.map(turn => turn.text);

/** 一次正在等的回答：答什么、什么时候答，由测试定 */
export interface Waiting {
  input: AnswerInput;
  caller: Caller;
  reply(text: string, more?: Partial<AnswerResult>): void;
  fail(error: Error): void;
}

/** 换掉 answer()：每问一句，就往 waiting 里放一个，等测试来答 */
export const waitingAnswers = (waiting: Waiting[]): Answer => (input, _gate, caller) => new Promise((resolve, reject) => {
  waiting.push({ input, caller, reply: (text, more) => resolve({ text, quotes: [], suggestMaterial: null, ...more }), fail: reject });
});

/** 让已经能往下走的都走完 */
export const settle = () => new Promise(done => setImmediate(done));
