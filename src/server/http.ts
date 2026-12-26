// 每个接口都从 route() 过：认出访客、检查内容、把错误写成人能看懂的话。
import { randomUUID } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import type { z } from "zod";
import { PROJECT_HEADER, VISITOR_HEADER } from "../shared/api";
import { assistant } from "./assistant";
import { explain, Refusal } from "./errors";

const COOKIE = "visitor";
const KEEP_SECONDS = 7 * 24 * 3600;
const MAX_BYTES = 10 * 1024 * 1024;

export interface Call<P> {
  /** 东西放在谁名下：哪个访客、看的是哪一场 */
  visitor: string;
  /** 他开着的项目 */
  projectId: string;
  params: P;
  request: NextRequest;
  /** 读请求内容，并按格式检查 */
  body<T>(schema: z.ZodType<T>): Promise<T>;
  /** 读上传的文件 */
  form(): Promise<FormData>;
}

export function route<P = object>(handle: (call: Call<P>) => unknown) {
  return async (request: NextRequest, context: { params: Promise<P> }): Promise<NextResponse> => {
    const known = [request.cookies.get(COOKIE)?.value, request.headers.get(VISITOR_HEADER)].find(id => id && /^[0-9a-f-]{36}$/.test(id));
    const visitor = known ?? randomUUID();
    const response = await answer(request, async () => {
      refuseOtherSites(request);
      const { room, project } = openedBy(visitor, request);
      assistant().store.openVisitor(room);
      return handle({
        visitor: room, projectId: project.id, request,
        params: await context.params,
        body: async schema => check(schema, await readBytes(request)),
        form: async () => new Response(await readBytes(request), { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData(),
      });
    });
    if (request.method !== "GET") assistant().copies?.changed();
    remember(response, visitor, request);
    return response;
  };
}

/** 他开着的项目，和它在哪一场。没带、或者项目已经没了，就是第一场 */
function openedBy(visitor: string, request: NextRequest) {
  const wanted = request.nextUrl.searchParams.get("project") ?? request.headers.get(PROJECT_HEADER);
  const all = assistant().store.everyProject(visitor);
  return all.find(({ project }) => project.id === wanted) ?? all[0]!;
}

async function answer(request: NextRequest, work: () => Promise<unknown>): Promise<NextResponse> {
  try {
    return NextResponse.json((await work()) ?? {});
  } catch (error) {
    const { status, body } = explain(error);
    return NextResponse.json(body, { status });
  }
}

/** 线上嵌在魔搭的页面里显示，那种情况下浏览器只肯存下面这种 cookie；有的手机浏览器连这种也不存，所以头里也带一份 */
function remember(response: NextResponse, visitor: string, request: NextRequest): void {
  const https = (request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol).startsWith("https");
  response.cookies.set(COOKIE, visitor, {
    httpOnly: true, path: "/", maxAge: KEEP_SECONDS, secure: https, sameSite: https ? "none" : "lax", partitioned: https,
  });
  response.headers.set(VISITOR_HEADER, visitor);
}

/** 别的网站的页面不能替访客改东西 */
function refuseOtherSites(request: NextRequest): void {
  const from = request.headers.get("sec-fetch-site");
  if (request.method !== "GET" && from && from !== "same-origin") throw new Refusal("bad_input", "这个操作不是从助手的页面发出来的。");
}

/** 边收边数，超了就不收，免得有人传一个很大的文件把内存占满 */
async function readBytes(request: Request): Promise<Buffer<ArrayBuffer>> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of request.body ?? []) {
    size += part.length;
    if (size > MAX_BYTES) throw new Refusal("bad_input", "太大了，一次最多 10 MB。");
    parts.push(part);
  }
  return Buffer.concat(parts);
}

function check<T>(schema: z.ZodType<T>, bytes: Buffer): T {
  let input: unknown;
  try {
    input = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new Refusal("bad_input", "内容没传完整，再试一次。");
  }
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const tooLong = result.error.issues.find(issue => issue.code === "too_big");
  throw new Refusal("bad_input", tooLong ? sayLimit(Number(tooLong.maximum)) : "有一项没填或者填得不对，看一下再试。");
}

/** 上万字的只有材料，能分成几份加；别的都是一句话，得写短一点 */
const sayLimit = (most: number) => (most >= 10_000 ? `内容太长了，最多 ${most / 10_000} 万字，分成几份再试。` : `太长了，最多 ${most} 个字。`);
