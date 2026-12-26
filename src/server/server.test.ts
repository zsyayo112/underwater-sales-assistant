// 从接口进、从接口看：访客分不分得开、出错时说不说人话、连点会不会多跑。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { POST as editMaterial } from "@/app/api/materials/[id]/route";
import { POST as addMaterial } from "@/app/api/materials/route";
import { POST as removeProject } from "@/app/api/projects/[id]/route";
import { POST as addProject } from "@/app/api/projects/route";
import { POST as reset } from "@/app/api/reset/route";
import { GET as getRun, POST as actOnRun } from "@/app/api/runs/[id]/route";
import { POST as startRun } from "@/app/api/runs/route";
import { POST as editSettings } from "@/app/api/settings/route";
import { GET as getState } from "@/app/api/state/route";
import { POST as editTodo } from "@/app/api/todos/[id]/route";
import { PageState, PROJECT_HEADER, VISITOR_HEADER } from "../shared/api";
import type { ModelGate } from "../shared/contracts";
import { openStore } from "../store/db";
import { openQueue } from "../store/queue";
import { fact, result, tempFolder, todo } from "../store/testing";
import { useAssistant } from "./assistant";
import { connect } from "./state";
import { browser, type Options, post } from "./testing";

const note = { projectId: "bridge", kind: "note", title: "便签", time: null, by: "林可", text: "南渡也一起拍" };
const patch = (id: string, body: unknown): Options => ({ method: "POST", id, body });

let store: ReturnType<typeof openStore>;
let queue: ReturnType<typeof openQueue>;
let clean: () => void;

beforeEach(() => {
  const folder = tempFolder();
  store = openStore(folder.file("test.db"));
  queue = openQueue(folder.file("test.db"), { maxWaiting: 3 });
  useAssistant({ store, queue, gate: {} as ModelGate, product: "标准包包括主机" });
  clean = () => { store.close(); queue.close(); folder.remove(); };
});
afterEach(() => {
  vi.unstubAllEnvs();
  clean();
});

test("只用 GET 和 POST：别的办法会被线上的网关拦下，勾待办、改材料就全都不管用", () => {
  const routes = readdirSync("app/api", { recursive: true, encoding: "utf8" }).filter(file => file.endsWith("route.ts")).map(file => readFileSync(join("app/api", file), "utf8"));
  const handled = routes.flatMap(code => [...code.matchAll(/export (?:const|(?:async )?function) ([A-Z]+)\b/g)].map(m => m[1]));
  const sent = [...readFileSync("components/api.ts", "utf8").matchAll(/request\("([A-Z]+)"/g)].map(m => m[1]);
  expect([routes.length > 10, sent.length > 10]).toEqual([true, true]);
  expect([...handled, ...sent].filter(method => method !== "GET" && method !== "POST")).toEqual([]);
});

describe("打开页面", () => {
  test("第一次来就有示例材料，格式和约定的一样；再来还是同一个人", async () => {
    const lin = browser();
    const first = await lin(getState);
    expect(PageState.parse(first.data)).toMatchObject({ projectId: "bridge", nowIsSet: true, product: "标准包包括主机", run: null });
    expect(first.data.materials.length).toBeGreaterThanOrEqual(5);
    await lin(addMaterial, post(note));
    expect((await lin(getState)).data.materials).toHaveLength(first.data.materials.length + 1);
  });

  test("cookie：网页脚本读不到；本地用普通的，线上用能嵌在别的网站里的", async () => {
    const { set } = await browser()(getState);
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=lax/i);
    expect(set).not.toMatch(/Secure/i);
    const online = (await browser()(getState, { headers: { "x-forwarded-proto": "https" } })).set;
    expect(online).toMatch(/SameSite=none/i);
    expect(online).toMatch(/Secure/i);
    expect(online).toMatch(/Partitioned/i);
  });

  test("不肯存 cookie 的浏览器：把头里的编号带回来，还是同一个人；编号写得不对就当新来的", async () => {
    const first = await browser()(addMaterial, post(note));
    const again = (visitor: string) => browser()(getState, { headers: { [VISITOR_HEADER]: visitor } }); // 每次都是空的 cookie
    const mine = (state: { data: any }) => state.data.materials.some((m: { id: string }) => m.id === first.data.id);
    expect(mine(await again(first.visitor))).toBe(true);
    expect(mine(await again("lin"))).toBe(false);
    expect((await again(first.visitor)).visitor).toBe(first.visitor);
  });

  test("别人加的材料、编号，我都看不到也改不了", async () => {
    const [lin, other] = [browser(), browser()];
    const mine = (await lin(addMaterial, post(note))).data;
    expect((await other(getState)).data.materials.map((m: { id: string }) => m.id)).not.toContain(mine.id);
    expect(await other(editMaterial, patch(mine.id, { version: 1, patch: { text: "改别人的" } }))).toMatchObject({ status: 404, data: { code: "not_found" } });
  });

  test("别的项目的材料：被这个项目引用了原话的才显示", async () => {
    const lin = browser();
    const wharf = (await lin(addProject, post({ name: "码头", code: null }))).data;
    const [quoted, unrelated, unsorted] = await Promise.all([wharf.id, wharf.id, null].map(async (projectId, i) => (await lin(addMaterial, post({ ...note, projectId, text: `第 ${i} 份` }))).data));
    const visitor = (await lin(getState)).set.match(/visitor=([^;]+)/)![1]!;
    store.saveResult(visitor, "bridge", "r1", result({ facts: [fact("f1", "第 0 份", { quotes: [{ materialId: quoted.id, text: "第 0 份" }] })] }));
    const ids = (await lin(getState)).data.materials.map((m: { id: string }) => m.id);
    expect(ids).toContain(quoted.id);
    expect(ids).toContain(unsorted.id);
    expect(ids).not.toContain(unrelated.id);
    expect((await lin(getState, { query: `?project=${wharf.id}` })).data.projectId).toBe(wharf.id);
  });

  test("示例有三场拜访：点项目名换过去，各有各的材料、结果和现在", async () => {
    const lin = browser();
    const bridge = (await lin(getState)).data;
    expect(bridge.projects.map((p: { id: string }) => p.id)).toEqual(["bridge", "university", "reservoir"]);
    for (const [id, now] of [["university", "2026-12-16T15:30:00+08:00"], ["reservoir", "2026-12-22T17:45:00+08:00"]] as const) {
      const { data } = await lin(getState, { query: `?project=${id}` });
      expect(PageState.parse(data)).toMatchObject({ projectId: id, now, projects: bridge.projects });
      expect(data.materials).toHaveLength(5);
      expect(data.materials.every((m: { projectId: string }) => m.projectId === id)).toBe(true);
    }
    expect((await lin(getState)).data).toEqual(bridge);
  });

  test("在哪一场里改的，就只改那一场；别的编号混不进来", async () => {
    const lin = browser();
    const inside = (project: string, options: Options = {}): Options => ({ ...options, headers: { [PROJECT_HEADER]: project } });
    await lin(getState);
    const added = (await lin(addMaterial, inside("reservoir", post({ ...note, projectId: "reservoir" })))).data;
    await lin(editSettings, inside("reservoir", patch("", { now: "2026-12-25T10:00:00+08:00" })));
    const at = async (project: string) => (await lin(getState, inside(project))).data;
    expect([(await at("bridge")).materials.length, (await at("reservoir")).materials.length]).toEqual([5, 6]);
    expect([(await at("bridge")).now, (await at("reservoir")).now]).toEqual(["2026-12-18T14:10:00+08:00", "2026-12-25T10:00:00+08:00"]);
    // 拿着水库的编号去改桥，找不到
    expect((await lin(editMaterial, inside("bridge", patch(added.id, { version: 1, patch: { removed: true } })))).status).toBe(404);
    expect((await lin(addMaterial, inside("bridge", post({ ...note, projectId: "reservoir" })))).status).toBe(404);
    // 清空也只清开着的那一场
    await lin(addMaterial, inside("bridge", post(note)));
    await lin(reset, inside("reservoir", { method: "POST" }));
    expect([(await at("bridge")).materials.length, (await at("reservoir")).materials.length]).toEqual([6, 5]);
    // 不认识的项目，就打开第一场
    expect((await at("no-such-project")).projectId).toBe("bridge");
  });

  test("自己建的项目放在建的时候正看着的那一场里，从哪一场都能打开", async () => {
    const lin = browser();
    await lin(getState);
    const mine = (await lin(addProject, post({ name: "码头", code: null }, { headers: { [PROJECT_HEADER]: "reservoir" } }))).data;
    const { data } = await lin(getState);
    expect(data.projectId).toBe("bridge");
    expect(data.projects.map((p: { name: string }) => p.name).at(-1)).toBe("码头");
    const opened = (await lin(getState, { query: `?project=${mine.id}` })).data;
    expect(opened).toMatchObject({ projectId: mine.id, nowIsSet: false, materials: [], isSample: false });
    expect((await browser()(getState, { query: `?project=${mine.id}` })).data.projectId).toBe("bridge"); // 别人打不开
  });

  test("自己建的项目有自己的时间：没拨过是真实时间，拨了示例不变，拨示例它也不变；别人的也不变", async () => {
    const [lin, other] = [browser(), browser()];
    const mine = (await lin(addProject, post({ name: "码头", code: null }))).data;
    const time = async (who: ReturnType<typeof browser>, project: string) => {
      const { now, nowIsSet } = (await who(getState, { query: `?project=${project}` })).data;
      return nowIsSet ? now : "真实时间";
    };
    const sample = await time(lin, "bridge");
    expect(await time(lin, mine.id)).toBe("真实时间");
    expect(Math.abs(Date.parse((await lin(getState, { query: `?project=${mine.id}` })).data.now) - Date.now())).toBeLessThan(5_000);

    const [mineAt, sampleAt] = ["2027-01-05T09:00:00+08:00", "2026-12-21T16:00:00+08:00"];
    const saved = await lin(editSettings, { ...patch("", { now: mineAt, pretendPrimaryDown: true }), headers: { [PROJECT_HEADER]: mine.id } });
    expect(saved.data).toEqual({ now: mineAt, nowIsSet: true, pretendPrimaryDown: true });
    expect([await time(lin, mine.id), await time(lin, "bridge"), await time(other, "bridge")]).toEqual([mineAt, sample, sample]);
    expect((await lin(getState)).data.pretendPrimaryDown).toBe(true); // 这个开关还是一份
    await lin(editSettings, patch("", { now: sampleAt }));
    expect([await time(lin, mine.id), await time(lin, "bridge")]).toEqual([mineAt, sampleAt]);
    await lin(reset, { method: "POST" });
    expect([await time(lin, mine.id), await time(lin, "bridge")]).toEqual(["真实时间", sample]);
  });

  test("重名的项目：打开已经有的那个，不再建一个", async () => {
    const lin = browser();
    const { projects } = (await lin(getState)).data;
    const mine = (await lin(addProject, post({ name: "码头", code: null }))).data;
    expect((await lin(addProject, post({ name: " 码头 ", code: null }, { headers: { [PROJECT_HEADER]: "reservoir" } }))).data).toEqual(mine);
    expect((await lin(addProject, post({ name: projects[2].name, code: null }))).data).toEqual(projects[2]);
    expect((await lin(getState)).data.projects).toHaveLength(4);
    expect((await browser()(addProject, post({ name: "码头", code: null }))).data.id).not.toBe(mine.id); // 别人也有个码头
  });

  test("删掉自己建的项目：开着别的项目也能删，返回它旁边的示例；示例不动、不能删，别人的删不了", async () => {
    const lin = browser();
    const inside = (project: string, options: Options): Options => ({ ...options, headers: { [PROJECT_HEADER]: project } });
    const sample = (await lin(getState, { query: "?project=reservoir" })).data;
    const { id } = (await lin(addProject, inside("reservoir", post({ name: "码头", code: null })))).data;
    await lin(addMaterial, inside(id, post({ ...note, projectId: id })));

    expect((await browser()(removeProject, patch(id, { removed: true }))).status).toBe(404);
    expect((await lin(removeProject, patch(id, { removed: false }))).status).toBe(400);
    expect(await lin(removeProject, patch("reservoir", { removed: true }))).toMatchObject({ status: 400, data: { message: "示例项目不能删。" } });
    expect((await lin(removeProject, inside("bridge", patch(id, { removed: true })))).data.id).toBe("reservoir");
    expect((await lin(getState, { query: "?project=reservoir" })).data).toEqual(sample);
    expect((await lin(removeProject, patch(id, { removed: true }))).status).toBe(404);
  });

  test("恢复示例：自己建的项目和里面的材料都在", async () => {
    const lin = browser();
    const { id } = (await lin(addProject, post({ name: "码头", code: null }))).data;
    await lin(addMaterial, post({ ...note, projectId: id }));
    await lin(reset, { method: "POST" });
    expect((await lin(getState, { query: `?project=${id}` })).data).toMatchObject({ projectId: id, materials: [{ text: note.text }] });
  });

  test("拨时间、清空，都马上生效", async () => {
    const lin = browser();
    await lin(getState);
    const now = "2026-12-21T16:00:00+08:00";
    expect((await lin(editSettings, patch("", { now }))).data).toEqual({ now, nowIsSet: true, pretendPrimaryDown: false });
    expect((await lin(editSettings, patch("", { now: "明天" }))).status).toBe(400);
    await lin(addMaterial, post(note));
    await lin(reset, { method: "POST" });
    const { data } = await lin(getState);
    expect(data.now).toBe("2026-12-18T14:10:00+08:00");
    expect(data.materials.every((m: { origin: string }) => m.origin === "given")).toBe(true);
  });
});

describe("改材料", () => {
  test("两个页面同时改：后保存的收到 409 和现在的内容", async () => {
    const lin = browser();
    const { id } = (await lin(addMaterial, post(note))).data;
    expect((await lin(editMaterial, patch(id, { version: 1, patch: { text: "先改的" } }))).data).toMatchObject({ text: "先改的", version: 2 });
    expect(await lin(editMaterial, patch(id, { version: 1, patch: { text: "后改的" } }))).toMatchObject({ status: 409, data: { code: "conflict", current: { text: "先改的", version: 2 } } });
  });

  test("去掉、恢复，也能和别的改动一起", async () => {
    const lin = browser();
    const { id } = (await lin(addMaterial, post(note))).data;
    expect((await lin(editMaterial, patch(id, { version: 1, patch: { removed: true } }))).data.removed).toBe(true);
    expect((await lin(editMaterial, patch(id, { version: 1, patch: { removed: false, title: "新标题" } }))).data).toMatchObject({ removed: false, title: "新标题", version: 2 });
  });

  test.each([
    ["空的", { ...note, text: "   " }, /没填或者填得不对/],
    ["材料太长", { ...note, text: "字".repeat(60_001) }, /最多 6 万字，分成几份/],
    ["名字太长", { ...note, title: "字".repeat(101) }, /最多 100 个字/],
    ["别的项目编号", { ...note, projectId: "没有这个" }, /找不到这个项目/],
    ["不是 JSON", "{坏的", /没传完整/],
  ])("%s：不收，说清楚原因，不露技术细节", async (_, body, why) => {
    const { status, data } = await browser()(addMaterial, post(body));
    expect(status).toBeGreaterThanOrEqual(400);
    expect(status).toBeLessThan(500);
    expect(data.message).toMatch(why);
  });

  test("超过 10 MB：边收边数，不等收完就拒绝", async () => {
    const { status, data } = await browser()(addMaterial, post("字".repeat(4_000_000)));
    expect([status, data.message]).toEqual([400, "太大了，一次最多 10 MB。"]);
  });

  test("别的网站的页面发来的，不收", async () => {
    const lin = browser();
    await lin(getState);
    expect((await lin(reset, { method: "POST", headers: { "sec-fetch-site": "cross-site" } })).status).toBe(400);
    expect((await lin(reset, { method: "POST", headers: { "sec-fetch-site": "same-origin" } })).status).toBe(200);
  });

  test("程序自己出错：只说一句人话，细节留在服务器", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(store, "addMaterial").mockImplementation(() => { throw new Error("SQLITE_BUSY at C:/secret/path"); });
    const { status, data } = await browser()(addMaterial, post(note));
    expect([status, data]).toEqual([500, { code: "server", message: "服务器出了点问题，过一会儿再试。" }]);
    expect(log).toHaveBeenCalled();
  });
});

describe("重新整理", () => {
  const start = (lin: ReturnType<typeof browser>) => lin(startRun, post({ projectId: "bridge" }));

  test("连点 10 次只有 1 个任务，也只算 1 次", async () => {
    vi.stubEnv("RUNS_PER_HOUR", "2");
    const lin = browser();
    await lin(getState);
    const clicks = await Promise.all(Array.from({ length: 10 }, () => start(lin)));
    expect(new Set(clicks.map(click => click.data.run.id)).size).toBe(1);
    await lin(addMaterial, post(note));
    expect((await start(lin)).data.reused).toBe(false); // 第 2 次还有
    await lin(addMaterial, post(note));
    expect((await start(lin)).data.reused).toBe(true); // 用完了，但正在排队的那次还能看
  });

  test("三场合起来算次数，换一场不会多出来", async () => {
    vi.stubEnv("RUNS_PER_HOUR", "1");
    const lin = browser();
    await lin(getState);
    expect((await start(lin)).status).toBe(200);
    expect(await lin(startRun, post({ projectId: "reservoir" }, { headers: { [PROJECT_HEADER]: "reservoir" } }))).toMatchObject({ status: 429, data: { code: "too_many" } });
  });

  test("次数用完，又没有在跑的：说明什么时候可以再来", async () => {
    vi.stubEnv("RUNS_PER_HOUR", "0");
    const lin = browser();
    await lin(getState);
    expect(await start(lin)).toMatchObject({ status: 429, data: { code: "too_many", message: expect.stringContaining("分钟以后") } });
  });

  test("今天的钱花完了：不再整理，说清明天可以再来；已经有的结果照样看得到", async () => {
    const lin = browser();
    const before = (await lin(getState)).data;
    vi.stubEnv("YUAN_PER_DAY", "1");
    store.spend(1);
    expect(await start(lin)).toMatchObject({ status: 429, data: { code: "too_many", message: expect.stringContaining("今天的模型费用到上限了") } });
    expect((await lin(getState)).data.todos).toEqual(before.todos);
  });

  test("人太多排不进去：不扣次数", async () => {
    vi.stubEnv("RUNS_PER_HOUR", "1");
    for (let i = 0; i < 3; i++) await start(browser());
    const late = browser();
    await late(getState);
    expect(await start(late)).toMatchObject({ status: 429, data: { message: expect.stringContaining("人太多") } });
    const visitor = (await late(getState)).set.match(/visitor=([^;]+)/)![1]!;
    expect(store.takeQuota(visitor, "整理", 0).left).toBe(1);
  });

  test("停止、接着跑；别人的任务动不了", async () => {
    const lin = browser();
    await lin(getState);
    const { id } = (await start(lin)).data.run;
    expect((await lin(actOnRun, post({ action: "stop" }, { id }))).data.state).toBe("停了");
    expect((await lin(actOnRun, post({ action: "resume" }, { id }))).data.state).toBe("排队");
    expect((await lin(getRun, { id })).data.id).toBe(id);
    for (const attempt of [browser()(getRun, { id }), browser()(actOnRun, post({ action: "stop" }, { id }))]) expect((await attempt).status).toBe(404);
  });

  test("新建的空项目不能整理，先请她加材料", async () => {
    const lin = browser();
    await lin(getState);
    const { id } = (await lin(addProject, post({ name: "码头", code: null }))).data;
    expect(await lin(startRun, post({ projectId: id }))).toMatchObject({ status: 400, data: { message: expect.stringContaining("先加一份") } });
  });
});

describe("待办接不接得上", () => {
  const ask = todo("t1", "问闫姐怎么报", { key: "价格|问|闫姐" });
  const quote = todo("t2", "报价给贺旭", { key: "价格|报|贺旭", state: "在等", waitingFor: "闫姐", after: ["价格|问|闫姐"] });

  test("前一条去掉，后一条写明缺什么；恢复以后提示消失", async () => {
    expect(connect([{ ...ask, removed: true }, quote])[1]!.missing).toBe("缺“问闫姐怎么报”的结果，那一条去掉了。");
    expect(connect([ask, quote])[1]!.missing).toBeNull();
  });

  test("前一条已经做完再去掉，或者她自己补上改成要做，都不提示", () => {
    expect(connect([{ ...ask, removed: true, state: "已解决" }, quote])[1]!.missing).toBeNull();
    expect(connect([{ ...ask, removed: true }, { ...quote, state: "要做" }])[1]!.missing).toBeNull();
  });

  const reply = todo("t3", "等丁工回几顶", { key: "帐篷|等回复|丁工", state: "在等", waitingFor: "丁工" });
  const price = todo("t4", "发租价给丁工", { key: "帐篷|发送|丁工", state: "在等", waitingFor: "丁工", after: ["帐篷|等回复|丁工"], dueText: "丁工回复后" });

  test("等的回话到了、勾掉了，就轮到后一条；取消勾选，又变回在等", () => {
    expect(connect([{ ...reply, state: "已解决" }, price])[1]).toEqual({ ...price, state: "要做", dueText: null });
    expect(connect([reply, price])[1]).toEqual(price);
    expect(connect([{ ...reply, state: "已解决" }, { ...price, dueText: "周五之前" }])[1]).toMatchObject({ state: "要做", dueText: "周五之前" });
    expect(connect([{ ...reply, state: "已解决" }, { ...price, state: "已解决" }])[1]).toEqual({ ...price, state: "已解决" });
  });

  test("要等好几条的，都到了才轮到；问出去、还没回话的，不算到了", () => {
    const both = { ...price, after: [...price.after!, ask.key] };
    expect(connect([{ ...reply, state: "已解决" }, ask, both])[2]!.state).toBe("在等");
    expect(connect([{ ...ask, state: "已解决" }, quote])[1]!.state).toBe("在等"); // 消息发给闫姐了，她还没报
  });

  test("她自己补上、改成要做的，不再写在等谁回复以后", () => {
    expect(connect([{ ...reply, removed: true }, { ...price, state: "要做" }])[1]).toMatchObject({ state: "要做", dueText: null, missing: null });
  });

  test("从接口去掉，页面马上看得到", async () => {
    const lin = browser();
    const visitor = (await lin(getState)).set.match(/visitor=([^;]+)/)![1]!;
    store.saveResult(visitor, "bridge", "r1", result({ todos: [ask, quote] }));
    await lin(editTodo, patch("t1", { removed: true }));
    expect((await lin(getState)).data.todos.find((t: { id: string }) => t.id === "t2").missing).toContain("问闫姐怎么报");
    await lin(editTodo, patch("t1", { removed: false }));
    expect((await lin(getState)).data.todos.find((t: { id: string }) => t.id === "t2").missing).toBeNull();
  });
});
