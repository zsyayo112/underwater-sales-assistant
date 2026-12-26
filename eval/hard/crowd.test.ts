// 拿一个小网站试：接口是真的那一套，只是不经过 Next。再在中间捣乱，看抓不抓得到。
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { buffer } from "node:stream/consumers";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, test } from "vitest";
import { POST as addMaterial } from "@/app/api/materials/route";
import { GET as getRun } from "@/app/api/runs/[id]/route";
import { POST as startRun } from "@/app/api/runs/route";
import { GET as getState } from "@/app/api/state/route";
import { type FakeOptions, fakeGate } from "../../src/agent/fake";
import { VISITOR_HEADER } from "../../src/shared/api";
import { describeCrowd, judgeCrowd, runCrowd, type Visit } from "./crowd";
import { openRoom, type Room } from "./room";

type Handler = (request: NextRequest, context: { params: Promise<any> }) => Promise<Response>;
const HANDLERS: Record<string, Handler> = { "GET state": getState, "POST materials": addMaterial, "POST runs": startRun, "GET runs": getRun };

interface Incoming { what: string; visitor: string | undefined; headers: Record<string, string>; room: Room }
/** 返回一个回应，就不往下走了；什么都不返回，照常 */
type Meddle = (request: Incoming) => Response | void;

let close = async () => {};
afterEach(() => close());

async function openSite(meddle: Meddle = () => {}, model: FakeOptions = {}): Promise<string> {
  const room = openRoom(fakeGate({ timeoutMs: 60_000, ...model }));
  const server = createServer(async (req, res) => {
    const [, api, name, id = ""] = new URL(req.url!, "http://site").pathname.split("/");
    const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)]));
    const what = `${req.method} ${name ?? ""}`;
    const body = await buffer(req);
    const meddled = meddle({ what, visitor: headers[VISITOR_HEADER], headers, room });
    const response = meddled ?? (api === "api"
      ? await HANDLERS[what]!(new NextRequest(`http://site${req.url}`, { method: req.method, headers, body: body.length ? new Uint8Array(body) : undefined }), { params: Promise.resolve({ id }) })
      : new Response('<script src="/_next/static/chunks/main.js"></script>'));
    res.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>(ready => server.listen(0, "127.0.0.1", ready));
  close = async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    await room.close();
  };
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

// 看进度不能太勤：十几个人每 5 毫秒看一次，电脑忙着回话，整理反而慢
const crowd = (url: string, people = 4) => runCrowd({ url, people, retryMs: 5, waitMs: 20, lookMs: 100, longestMs: 60_000 }, () => {});
const failed = (visits: Visit[]) => judgeCrowd(visits).filter(check => check.ok === false).map(check => check.rule);
const refuse = (status: number, message: string) => Response.json({ code: status === 429 ? "too_many" : "server", message }, { status });

describe("网站没毛病", () => {
  test("每个人都做完，各看各的；连点只跑一次；像浏览器一样带着标识，也去拿了脚本", async () => {
    const seen: Incoming[] = [];
    const visits = await crowd(await openSite(request => void seen.push(request)), 12);
    expect(failed(visits)).toEqual([]);
    expect(visits.map(v => v.clicks)).toEqual([...Array(10).fill(10), 1, 1]);
    expect(new Set(visits.map(v => v.code)).size).toBe(12);
    expect(seen.every(r => /Mozilla.*Chrome/.test(r.headers["user-agent"]!) && !r.headers.cookie)).toBe(true);
    expect(seen.filter(r => r.what === "GET static")).toHaveLength(12);
    // 只有头一次没有编号，以后都是同一个
    expect(new Set(seen.filter(r => r.visitor).map(r => r.visitor)).size).toBe(12);
    expect(seen.filter(r => r.what === "GET state" && !r.visitor)).toHaveLength(12);
  }, 60_000);
});

describe("网站有毛病，要抓得到", () => {
  test("有个人看到的是别人的页面", async () => {
    let first: string | undefined;
    const visits = await crowd(await openSite(({ what, visitor, headers }) => {
      first ??= visitor;
      if (what === "GET state" && visitor && Math.random() < 0.5) headers[VISITOR_HEADER] = first!;
    }));
    expect(failed(visits)).toContain("谁都没看到别人的内容");
  });

  test("连点跑了好几次", async () => {
    let left = 3;
    const visits = await crowd(await openSite(({ what, visitor, room }) => {
      // 点到一半材料变了，排队的就认不出是同一次
      if (what === "POST runs" && left-- > 0) room.store.addMaterial(visitor!, { projectId: null, kind: "note", title: "便签", time: null, by: null, text: "又变了", origin: "user" });
    }), 1);
    expect(failed(visits)).toEqual(["连点 10 次，只跑 1 次"]);
    expect(visits[0]!.runs).toBeGreaterThan(1);
  });

  test("做完了，结果里却没有自己加的内容", async () => {
    const visits = await crowd(await openSite(undefined, { replies: { 读材料: { facts: [], people: [], present: [] } } }), 1);
    expect(failed(visits)).toEqual(["做完以后，结果里有自己刚加的内容"]);
  });

  test("网站出错、断网：再试，但每次都记下来", async () => {
    let left = 2;
    const visits = await crowd(await openSite(({ what }) => (what === "POST materials" && left-- > 0 ? refuse(500, "服务器出了点问题") : undefined)), 1);
    expect(failed(visits)).toEqual(["没有出错"]);
    expect(visits[0]!.errors).toEqual(Array(2).fill("POST /api/materials：500 服务器出了点问题"));

    const nobody = await crowd("http://127.0.0.1:1", 1);
    expect(failed(nobody)).toEqual(["每个人都做完了", "没有出错"]);
    expect(nobody[0]!.errors[0]).toMatch(/^GET \/：连不上，/);
  });

  test("整理出错：写明原因", async () => {
    const visits = await crowd(await openSite(undefined, { down: "两个都坏" }), 1);
    expect(failed(visits)).toEqual(["每个人都做完了", "没有出错"]);
    expect(visits[0]!.errors).toEqual([expect.stringMatching(/^整理出错：.*连不上/)]);
  });
});

describe("太多人", () => {
  test("过一会儿再点，能排进去就不算出错；原话和次数记下来", async () => {
    let left = 12;
    const visits = await crowd(await openSite(({ what }) => (what === "POST runs" && left-- > 0 ? refuse(429, "现在用的人太多，排不进去了。") : undefined)), 1);
    expect(failed(visits)).toEqual([]);
    expect(visits[0]!.refused).toEqual(Array(12).fill("现在用的人太多，排不进去了。"));
    expect(describeCrowd(visits, "http://site").join("\n")).toContain("| 现在用的人太多，排不进去了。 | 12 |");
  });

  test("这个小时的次数用完了，等也没用，马上算出错", async () => {
    const visits = await crowd(await openSite(({ what }) => (what === "POST runs" ? refuse(429, "这个小时已经整理了 10 次，40 分钟以后可以再来。") : undefined)), 1);
    expect(failed(visits)).toEqual(["每个人都做完了", "没有出错"]);
    expect(visits[0]!.errors).toEqual(["一直没排进去：这个小时已经整理了 10 次，40 分钟以后可以再来。"]);
  });
});
