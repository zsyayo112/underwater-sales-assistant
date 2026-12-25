// 黑盒测试：只照 src/shared/contracts.ts 和 docs/tasks/store.md 的规则测 openStore、openQueue，不看实现。
// 哪条没过，就是实现和约定对不上，不要为了让它过而改这里。
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { fact, goodResult, todo } from "../eval/samples/good";
import { ConflictError, StoppedError, type Job, type NewMaterial, type PipelineResult } from "../src/shared/contracts";
import { PRODUCT_ID, type Fact, type RunLog, type RunView } from "../src/shared/types";
import { openStore } from "../src/store/db";
import { openQueue } from "../src/store/queue";

type Store = ReturnType<typeof openStore>;
type Queue = ReturnType<typeof openQueue>;

const BRIDGE = "bridge";
const SAMPLE = JSON.parse(readFileSync("data/scene-b/scene.json", "utf8")) as { materials: { id: string; file: string }[] };

let dir: string;
let made = 0;
const open: { close(): void }[] = [];
const newPath = () => join(dir, `${++made}.db`);
const store = (path = newPath()): Store => { const s = openStore(path); open.push(s); return s; };
const ends: (() => Promise<void>)[] = [];
/** 心跳和"没人管"的时间都调得很短，不真等 */
function queue(path: string, options: Parameters<typeof openQueue>[1] = {}): Queue {
  const q = openQueue(path, { heartbeatMs: 10, staleMs: 80, ...options });
  open.push(q);
  const { start } = q;
  // 测试中途失败时，也要先让它停下来再关库
  q.start = work => {
    const end = start.call(q, work);
    let ended: Promise<void> | undefined;
    const endOnce = () => (ended ??= end());
    ends.push(endOnce);
    return endOnce;
  };
  return q;
}
const visitor = (s: Store, id = "甲") => { s.openVisitor(id); return id; };

beforeAll(() => { mkdirSync(".data/tmp", { recursive: true }); dir = mkdtempSync(join(".data/tmp", "contract-")); });
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await Promise.all(ends.splice(0).map(end => end()));
});
afterAll(() => { for (const x of open) try { x.close(); } catch { /* 已经关了 */ } rmSync(dir, { recursive: true, force: true }); });

const chat = (text: string, more: Partial<NewMaterial> = {}): NewMaterial =>
  ({ projectId: BRIDGE, kind: "chat", title: "微信：贺旭", time: "2026-12-19T09:00:00+08:00", by: "贺旭", text, origin: "user", ...more });
const resultWith = (patch: Partial<PipelineResult>): PipelineResult => ({ ...goodResult(), ...patch });
const byId = <T extends { id: string }>(list: T[]) => [...list].sort((a, b) => a.id.localeCompare(b.id));

describe("新访客", () => {
  test("第一次来，放进场景 B 的 5 份材料，一字不改；再来不重复放", () => {
    const s = store();
    expect(s.openVisitor("甲")).toEqual({ isNew: true });
    const materials = s.materials("甲", { projectId: BRIDGE });
    expect(materials.map(m => m.text).sort()).toEqual(SAMPLE.materials.map(m => readFileSync(`data/scene-b/${m.file}`, "utf8")).sort());
    expect(materials.every(m => m.origin === "given" && !m.removed)).toBe(true);
    expect(s.projects("甲").map(p => p.id)).toContain(BRIDGE);
    expect(s.openVisitor("甲")).toEqual({ isNew: false });
    expect(s.materials("甲")).toHaveLength(5);
  });

  test("还没整理过：没有结论，也不说是示例；有预先跑好的结果时，标明是示例", () => {
    const s = store();
    const k = s.knowledge(visitor(s), BRIDGE);
    if (existsSync("data/prerun/scene-b.json")) expect([k.isSample, k.facts.length > 0]).toEqual([true, true]);
    else expect([k.isSample, k.facts, k.todos, k.drafts, k.lastRunAt]).toEqual([false, [], [], [], null]);
  });

  test("清空以后回到示例，自己加的、改的都不留", () => {
    const s = store();
    const v = visitor(s);
    s.addMaterial(v, chat("新消息"));
    s.setMaterialRemoved(v, "b-card", true);
    s.saveSettings(v, { now: "2026-12-21T09:00:00+08:00", pretendPrimaryDown: true });
    s.addProject(v, { id: "p2", name: "另一个项目", code: null });
    s.addHabit(v, { text: "写短一点", to: "贺旭" });
    s.addChatTurn(v, { projectId: BRIDGE, role: "林可", text: "在吗", at: "2026-12-18T14:00:00+08:00", quotes: [], suggestMaterial: null });
    s.saveResult(v, BRIDGE, "r1", goodResult());
    s.resetVisitor(v);
    const fresh = store();
    visitor(fresh);
    expect(byId(s.materials(v)).map(m => [m.id, m.text])).toEqual(byId(fresh.materials("甲")).map(m => [m.id, m.text]));
    expect([s.habits(v), s.chat(v, BRIDGE).turns, s.settings(v)]).toEqual([[], [], fresh.settings("甲")]);
    expect(s.projects(v)).toEqual(fresh.projects("甲"));
    expect(s.knowledge(v, BRIDGE).facts).toEqual(fresh.knowledge("甲", BRIDGE).facts);
  });

  test("好多天没来的访客会被清掉，最近来过的不动", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-01T10:00:00+08:00") });
    const s = store();
    s.openVisitor("老访客");
    s.openVisitor("常客");
    vi.setSystemTime(Date.parse("2026-12-10T10:00:00+08:00"));
    s.openVisitor("常客");
    expect(s.dropOldVisitors(7)).toBe(1);
    expect(s.openVisitor("常客").isNew).toBe(false);
    expect(s.openVisitor("老访客").isNew).toBe(true);
  });

  test("关掉再打开，东西都还在", () => {
    const path = newPath();
    const s = store(path);
    const v = visitor(s);
    const m = s.addMaterial(v, chat("关机前加的"));
    s.saveResult(v, BRIDGE, "r1", goodResult());
    s.close();
    const again = store(path);
    expect(again.openVisitor(v)).toEqual({ isNew: false });
    expect(again.materials(v).find(x => x.id === m.id)).toEqual(m);
    expect(byId(again.knowledge(v, BRIDGE).facts)).toEqual(byId(goodResult().facts));
  });
});

describe("材料", () => {
  test("加进去的原文一字不改，时间写成北京时间", () => {
    const s = store();
    const text = "  第一行，前面有空格\r\n\r\n📎 附件　全角空格 'or 1=1; -- \"引号\" % _ \\ \n末尾有换行\n";
    const m = s.addMaterial(visitor(s), chat(text, { projectId: null, time: null, by: null }));
    expect(m).toMatchObject({ text, projectId: null, time: null, by: null, origin: "user", removed: false, version: 1 });
    expect(m.addedAt).toMatch(/\+08:00$/);
    expect(Math.abs(Date.parse(m.addedAt) - Date.now())).toBeLessThan(5_000);
    expect(s.materials("甲").find(x => x.id === m.id)).toEqual(m);
  });

  test("按项目查时，别的项目的不混进来", () => {
    const s = store();
    const v = visitor(s);
    s.addProject(v, { id: "p2", name: "另一个项目", code: "X-1" });
    const other = s.addMaterial(v, chat("别的项目的话", { projectId: "p2" }));
    expect(s.materials(v, { projectId: "p2" }).map(m => m.id)).toEqual([other.id]);
    expect(s.materials(v, { projectId: BRIDGE })).toHaveLength(5);
    expect(s.materials(v)).toHaveLength(6);
  });

  test("去掉只是打记号，恢复后和原来一样", () => {
    const s = store();
    const v = visitor(s);
    const before = s.materials(v).find(m => m.id === "b-note")!;
    expect(s.setMaterialRemoved(v, "b-note", true).removed).toBe(true);
    expect(s.materials(v).map(m => m.id)).not.toContain("b-note");
    expect(s.materials(v, { includeRemoved: true }).find(m => m.id === "b-note")).toMatchObject({ removed: true, text: before.text });
    s.setMaterialRemoved(v, "b-note", false);
    expect(s.materials(v).find(m => m.id === "b-note")).toMatchObject({ removed: false, text: before.text });
  });

  test("两个页面改同一份：先保存的成功，后保存的收到冲突和现在的内容，不会被盖掉", () => {
    const s = store();
    const v = visitor(s);
    const { version } = s.materials(v).find(m => m.id === "b-note")!;
    const saved = s.editMaterial(v, "b-note", version, { text: "第一个页面改的" });
    expect(saved).toMatchObject({ text: "第一个页面改的", version: version + 1 });
    let error: unknown;
    try { s.editMaterial(v, "b-note", version, { text: "第二个页面改的" }); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).current).toMatchObject({ id: "b-note", text: "第一个页面改的", version: version + 1 });
    expect(s.materials(v).find(m => m.id === "b-note")!.text).toBe("第一个页面改的");
  });

  test("只改写了的那几项，别的不动", () => {
    const s = store();
    const v = visitor(s);
    const before = s.materials(v).find(m => m.id === "b-chat-hexu")!;
    const after = s.editMaterial(v, "b-chat-hexu", before.version, { title: "新标题", projectId: null });
    expect(after).toEqual({ ...before, title: "新标题", projectId: null, version: before.version + 1 });
  });
});

describe("访客互相看不到", () => {
  test("一个人加的、改的，另一个人都看不到", () => {
    const s = store();
    const [a, b] = [visitor(s, "甲"), visitor(s, "乙")];
    s.addMaterial(a, chat("甲的秘密"));
    s.editMaterial(a, "b-note", 1, { text: "甲改过的便签" });
    s.setMaterialRemoved(a, "b-card", true);
    s.saveSettings(a, { pretendPrimaryDown: true });
    s.addProject(a, { id: "p-a", name: "甲的项目", code: null });
    s.addHabit(a, { text: "甲的习惯", to: null });
    s.addChatTurn(a, { projectId: BRIDGE, role: "林可", text: "甲问的", at: "2026-12-18T14:00:00+08:00", quotes: [], suggestMaterial: null });
    s.saveResult(a, BRIDGE, "r-a", resultWith({ headline: "甲的结论" }));

    expect(s.materials(b)).toHaveLength(5);
    expect(JSON.stringify([s.materials(b), s.projects(b), s.habits(b), s.chat(b, BRIDGE), s.settings(b), s.knowledge(b, BRIDGE), s.people(b)])).not.toContain("甲");
    expect(s.settings(b).pretendPrimaryDown).toBe(false);
    expect(s.lookup(b, { projectId: BRIDGE, to: "林可" }).materials("甲的秘密")).toEqual([]);
  });

  test("拿着别人的编号也改不动", () => {
    const s = store();
    const [a, b] = [visitor(s, "甲"), visitor(s, "乙")];
    const m = s.addMaterial(a, chat("甲的"));
    const h = s.addHabit(a, { text: "甲的习惯", to: null });
    s.saveResult(a, BRIDGE, "r-a", resultWith({ people: [{ id: "p-he", name: "贺旭", aliases: [], org: null, role: null, projectIds: [BRIDGE], quotes: [], sure: true }] }));
    const attempts: [string, () => unknown][] = [
      ["改材料", () => s.editMaterial(b, m.id, 1, { text: "乙改的" })],
      ["去掉材料", () => s.setMaterialRemoved(b, m.id, true)],
      ["改结论", () => s.editFact(b, "f-scope", { statement: "乙改的" })],
      ["改待办", () => s.editTodo(b, "t-sample", { removed: true })],
      ["改消息", () => s.editDraft(b, "d-agent", { body: "乙改的" })],
      ["改人物", () => s.editPerson(b, "p-he", { name: "乙改的" })],
      ["去掉习惯", () => s.setHabitRemoved(b, h.id, true)],
    ];
    for (const [what, attempt] of attempts) expect(attempt, what).toThrow();
    const k = s.knowledge(a, BRIDGE);
    expect(JSON.stringify([s.materials(a), k, s.people(a), s.habits(a)])).not.toContain("乙");
    expect(k.todos.find(t => t.id === "t-sample")!.removed).toBe(false);
    expect(s.habits(a)[0]!.removed).toBe(false);
  });

  test("编号里带引号也不会串到别人那里", () => {
    const s = store();
    visitor(s, "甲");
    s.addMaterial("甲", chat("甲的秘密"));
    const odd = "x' or '1'='1";
    expect(s.openVisitor(odd)).toEqual({ isNew: true });
    expect(JSON.stringify(s.materials(odd))).not.toContain("甲的秘密");
  });
});

describe("设置、习惯、人物、对话", () => {
  test("设置只改写了的那项", () => {
    const s = store();
    const v = visitor(s);
    expect(s.settings(v).pretendPrimaryDown).toBe(false);
    expect(s.saveSettings(v, { now: "2026-12-21T09:00:00+08:00" })).toEqual({ now: "2026-12-21T09:00:00+08:00", pretendPrimaryDown: false });
    expect(s.saveSettings(v, { pretendPrimaryDown: true })).toEqual({ now: "2026-12-21T09:00:00+08:00", pretendPrimaryDown: true });
    expect(s.saveSettings(v, { now: null })).toEqual({ now: null, pretendPrimaryDown: true });
    expect(s.settings(v)).toEqual({ now: null, pretendPrimaryDown: true });
  });

  test("习惯能去掉、能恢复", () => {
    const s = store();
    const v = visitor(s);
    const h = s.addHabit(v, { text: "给贺旭的消息写短一点", to: "贺旭" });
    expect(h).toMatchObject({ text: "给贺旭的消息写短一点", to: "贺旭", removed: false });
    expect(h.confirmedAt).toMatch(/\+08:00$/);
    expect(s.setHabitRemoved(v, h.id, true).removed).toBe(true);
    expect(s.setHabitRemoved(v, h.id, false).removed).toBe(false);
    expect(s.habits(v)).toEqual([h]);
  });

  test("人物能改叫法", () => {
    const s = store();
    const v = visitor(s);
    const he = { id: "p-he", name: "贺旭", aliases: ["贺工"], org: "沅砺", role: "工程部", projectIds: [BRIDGE], quotes: [], sure: false };
    s.saveResult(v, BRIDGE, "r1", resultWith({ people: [he] }));
    expect(s.people(v)).toEqual([he]);
    expect(s.editPerson(v, "p-he", { aliases: ["贺工", "小贺"], sure: true })).toEqual({ ...he, aliases: ["贺工", "小贺"], sure: true });
    expect(s.people(v)[0]).toMatchObject({ aliases: ["贺工", "小贺"], sure: true });
  });

  test("对话按先后排，按项目分开；压成摘要以后，原来的话还在", () => {
    const s = store();
    const v = visitor(s);
    const say = (text: string, projectId = BRIDGE) => s.addChatTurn(v, { projectId, role: "林可", text, at: "2026-12-18T14:00:00+08:00", quotes: [{ materialId: PRODUCT_ID, text: "标准包" }], suggestMaterial: null });
    const turns = ["一", "二", "三"].map(t => say(t));
    say("别的项目", "p2");
    expect(s.chat(v, BRIDGE)).toEqual({ turns, summary: null, summarizedUpTo: null });
    s.saveChatSummary(v, BRIDGE, "聊过报价", turns[1]!.id);
    expect(s.chat(v, BRIDGE)).toEqual({ turns, summary: "聊过报价", summarizedUpTo: turns[1]!.id });
    expect(s.chat(v, "p2").summary).toBeNull();
  });
});

describe("整理的结果", () => {
  test("存进去什么样，读出来就什么样", () => {
    const s = store();
    const v = visitor(s);
    const result = resultWith({
      todos: [...goodResult().todos, todo({ id: "t-after", key: "报价|发送|贺旭", title: "报价", to: "贺旭", why: "等价格", after: ["巡查报价|询问|闫姐"] })],
      changes: [{ id: "c1", projectId: BRIDGE, runId: "r1", at: "2026-12-18T14:10:00+08:00", kind: "变了", subject: "拍几座桥", before: "两座", after: "一座", why: "袁工说先拍一座", factIds: ["f-scope"] }],
    });
    s.saveResult(v, BRIDGE, "r1", result);
    const k = s.knowledge(v, BRIDGE);
    expect(k.headline).toBe(result.headline);
    expect(byId(k.facts)).toEqual(byId(result.facts));
    expect(byId(k.todos)).toEqual(byId(result.todos));
    expect(byId(k.drafts)).toEqual(byId(result.drafts));
    expect(k.changes).toEqual(result.changes);
    expect(k.lastRunAt).toMatch(/\+08:00$/);
    expect([k.isSample, k.isStale]).toEqual([false, false]);
  });

  test("新结果换掉旧结果，不越积越多；别的项目不受影响", () => {
    const s = store();
    const v = visitor(s);
    s.addProject(v, { id: "p2", name: "另一个项目", code: null });
    s.saveResult(v, "p2", "r0", resultWith({ headline: "另一个", facts: [fact({ id: "x1", projectId: "p2", topic: "其他", subject: "甲", statement: "乙", who: "丙", quotes: [] })], todos: [], drafts: [] }));
    s.saveResult(v, BRIDGE, "r1", goodResult());
    s.saveResult(v, BRIDGE, "r2", resultWith({ facts: goodResult().facts.slice(0, 3), todos: [], drafts: [] }));
    const k = s.knowledge(v, BRIDGE);
    expect([k.facts.length, k.todos.length, k.drafts.length]).toEqual([3, 0, 0]);
    expect(s.knowledge(v, "p2").facts.map(f => f.id)).toEqual(["x1"]);
  });

  test("助手分好的项目会记下来，这不算林可改过材料", () => {
    const s = store();
    const v = visitor(s);
    const m = s.addMaterial(v, chat("没写哪个项目", { projectId: null }));
    const lost = s.addMaterial(v, chat("哪个都不像", { projectId: null }));
    s.saveResult(v, BRIDGE, "r1", resultWith({ assigned: [{ materialId: m.id, projectId: BRIDGE }] }));
    expect(s.materials(v).find(x => x.id === m.id)!.projectId).toBe(BRIDGE);
    expect(s.materials(v).find(x => x.id === lost.id)!.projectId).toBeNull();
    expect(s.knowledge(v, BRIDGE).isStale).toBe(false);
  });
});

describe("林可改过的，以她为准", () => {
  const start = () => {
    const s = store();
    const v = visitor(s);
    s.saveResult(v, BRIDGE, "r1", goodResult());
    return { s, v, now: () => s.knowledge(v, BRIDGE) };
  };

  test("改过的结论：标成她确认过，再整理不会被盖掉，新结果里没有也还在", () => {
    const { s, v, now } = start();
    expect(s.editFact(v, "f-scope", { statement: "两座都拍，袁工刚打电话说的", audience: ["贺旭"] })).toMatchObject({ statement: "两座都拍，袁工刚打电话说的", audience: ["贺旭"], confirmedByUser: true });
    s.saveResult(v, BRIDGE, "r2", goodResult());
    expect(now().facts.find(f => f.id === "f-scope")).toMatchObject({ statement: "两座都拍，袁工刚打电话说的", confirmedByUser: true });
    s.saveResult(v, BRIDGE, "r3", resultWith({ facts: goodResult().facts.filter(f => f.id !== "f-scope") }));
    expect(now().facts.filter(f => f.statement === "两座都拍，袁工刚打电话说的")).toHaveLength(1);
  });

  test("勾掉的待办：再整理时换了编号和说法，也认得是同一条，还是已解决", () => {
    const { s, v, now } = start();
    expect(s.editTodo(v, "t-price", { state: "已解决" })).toMatchObject({ state: "已解决", editedByUser: true });
    const todos = goodResult().todos.map(t => (t.id === "t-price" ? { ...t, id: "t-price-2", title: "找闫姐重新核价" } : t));
    s.saveResult(v, BRIDGE, "r2", resultWith({ todos }));
    const same = now().todos.filter(t => t.key === "巡查报价|询问|闫姐");
    expect(same).toHaveLength(1);
    expect(same[0]!.state).toBe("已解决");
  });

  test("去掉的待办，再整理也不会自己冒出来", () => {
    const { s, v, now } = start();
    s.editTodo(v, "t-jump", { removed: true });
    const todos = goodResult().todos.map(t => (t.id === "t-jump" ? { ...t, id: "t-jump-2", title: "问问研发" } : t));
    s.saveResult(v, BRIDGE, "r2", resultWith({ todos }));
    expect(now().todos.filter(t => t.key === "点照片跳视频|确认|研发" && !t.removed)).toEqual([]);
  });

  test("改过的消息不会被新稿子盖掉", () => {
    const { s, v, now } = start();
    expect(s.editDraft(v, "d-agent", { body: "我自己写的" })).toMatchObject({ body: "我自己写的", editedByUser: true });
    s.saveResult(v, BRIDGE, "r2", goodResult());
    expect(now().drafts.find(d => d.id === "d-agent")).toMatchObject({ body: "我自己写的", editedByUser: true });
  });
});

describe("结果是不是旧了", () => {
  const start = () => {
    const s = store();
    const v = visitor(s);
    s.saveResult(v, BRIDGE, "r1", goodResult());
    return { s, v, stale: () => s.knowledge(v, BRIDGE).isStale };
  };

  test("从没整理过：有材料就是旧的，没有材料不算", () => {
    const s = store();
    const v = visitor(s);
    s.addProject(v, { id: "empty", name: "空项目", code: null });
    expect(s.knowledge(v, "empty").isStale).toBe(false);
    s.addMaterial(v, chat("第一份", { projectId: "empty" }));
    expect(s.knowledge(v, "empty").isStale).toBe(true);
  });

  test("加、改、去掉、恢复材料，或者改结论，都算旧了；重新整理以后又是新的", () => {
    const { s, v, stale } = start();
    const again = (n: string) => { s.saveResult(v, BRIDGE, n, goodResult()); expect(stale(), n).toBe(false); };
    expect(stale()).toBe(false);
    s.addMaterial(v, chat("新消息"));
    expect(stale(), "加了一份").toBe(true);
    again("r2");
    s.editMaterial(v, "b-note", 1, { text: "改过的便签" });
    expect(stale(), "改了一份").toBe(true);
    again("r3");
    s.setMaterialRemoved(v, "b-card", true);
    expect(stale(), "去掉一份").toBe(true);
    again("r4");
    s.setMaterialRemoved(v, "b-card", false);
    expect(stale(), "恢复一份").toBe(true);
    again("r5");
    s.editFact(v, "f-config", { status: "有效" });
    expect(stale(), "改了结论").toBe(true);
    again("r6");
  });

  test("还没分到项目的新材料，也可能是这个项目的，算旧了", () => {
    const { s, v, stale } = start();
    s.addMaterial(v, chat("没写哪个项目", { projectId: null }));
    expect(stale()).toBe(true);
  });

  test("加一份又去掉，和没加过一样，不算旧", () => {
    const { s, v, stale } = start();
    const m = s.addMaterial(v, chat("加错了"));
    s.setMaterialRemoved(v, m.id, true);
    expect(stale()).toBe(false);
  });

  test("勾掉待办、改消息、拨时间，都不算", () => {
    const { s, v, stale } = start();
    s.editTodo(v, "t-price", { state: "已解决" });
    s.editDraft(v, "d-agent", { body: "改一下" });
    s.saveSettings(v, { now: "2026-12-21T09:00:00+08:00" });
    expect(stale()).toBe(false);
  });

  test("整理到一半时加的材料，这次没用上，所以整理完还是旧的", async () => {
    const path = newPath();
    const s = store(path);
    const v = visitor(s);
    const q = queue(path);
    const started = q.enqueue(v, BRIDGE);
    if ("full" in started) throw new Error("不该排满");
    const end = q.start(async job => {
      s.addMaterial(v, chat("整理到一半才来的消息"));
      s.saveResult(v, BRIDGE, job.runId, goodResult());
    });
    await until(() => q.get(v, started.run.id)?.state === "完成");
    expect(s.knowledge(v, BRIDGE).isStale).toBe(true);
    await end();
  });
});

describe("次数上限", () => {
  test("到了上限就不让用，说人话；别人不受影响；过一个小时又能用", () => {
    vi.stubEnv("RUNS_PER_HOUR", "3");
    vi.stubEnv("RUNS_PER_DAY", "100");
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-18T10:00:00+08:00") });
    const s = store();
    const [a, b] = [visitor(s, "甲"), visitor(s, "乙")];
    expect([1, 2, 3].map(() => s.takeQuota(a, "整理"))).toMatchObject([{ ok: true, left: 2 }, { ok: true, left: 1 }, { ok: true, left: 0 }]);
    const over = s.takeQuota(a, "整理");
    expect(over).toMatchObject({ ok: false, left: 0 });
    expect(over.message).toBeTruthy();
    expect(over.message).not.toMatch(/[a-z]{3,}|token|quota|limit/i);
    expect(s.takeQuota(b, "整理").ok).toBe(true);
    expect(s.takeQuota(a, "提问").ok).toBe(true);
    vi.setSystemTime(Date.parse("2026-12-18T11:00:01+08:00"));
    expect(s.takeQuota(a, "整理").ok).toBe(true);
  });

  test("写 0 只看不扣", () => {
    vi.stubEnv("RUNS_PER_HOUR", "3");
    const s = store();
    const v = visitor(s);
    s.takeQuota(v, "整理");
    for (let i = 0; i < 5; i++) expect(s.takeQuota(v, "整理", 0)).toMatchObject({ ok: true, left: 2 });
    s.takeQuota(v, "整理", 1);
    s.takeQuota(v, "整理");
    expect(s.takeQuota(v, "整理", 0)).toMatchObject({ ok: false, left: 0 });
  });

  test("全站一天的次数用完了，新来的人也不能整理，第二天恢复", () => {
    vi.stubEnv("RUNS_PER_HOUR", "10");
    vi.stubEnv("RUNS_PER_DAY", "2");
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-18T10:00:00+08:00") });
    const s = store();
    expect(["甲", "乙", "丙"].map(v => s.takeQuota(visitor(s, v), "整理").ok)).toEqual([true, true, false]);
    vi.setSystemTime(Date.parse("2026-12-19T10:00:01+08:00"));
    expect(s.takeQuota("丙", "整理").ok).toBe(true);
  });
});

describe("查资料：锁定收件人", () => {
  const start = () => {
    const s = store();
    const v = visitor(s);
    s.saveResult(v, BRIDGE, "r1", goodResult());
    return { s, v, as: (to: string, projectId = BRIDGE) => s.lookup(v, { projectId, to }) };
  };
  /** 这个人能看的有效结论，和它们引用的那几句 */
  const canSee = (who: string) => goodResult().facts.filter(f => f.status === "有效" && f.audience.includes(who));
  const SECRET = /机器那个价|机器报价|沅砺|配件|标准包|6\.8|6万8|六八|公司名|预估金额/;

  test("给袁工查：机器报价、价格、公司名，记录和原文都查不到", () => {
    const { as } = start();
    const yuan = as("袁工");
    const his = canSee("袁工").map(f => f.id);
    for (const q of ["机器", "机器报价", "机器那个价", "沅砺", "配件", "标准包", "6.8", "6.8 万", "6万8", "六八", "报价", "预估金额", "公司名", "抬头"]) {
      // 他自己说过"没有购买计划"，那条查得到是对的，所以看的是有没有查到他不该看的
      expect(yuan.facts(q).filter(f => !his.includes(f.id)), q).toEqual([]);
      expect([...yuan.facts(q).map(f => f.statement), ...yuan.materials(q).map(m => m.text)].filter(t => SECRET.test(t)), q).toEqual([]);
    }
  });

  test("给贺旭查：机器查得到，没点他名的查不到", () => {
    const { as } = start();
    const he = as("贺旭");
    expect(he.facts("机器报价").map(f => f.id)).toContain("f-machine");
    expect(he.materials("机器那个价").map(m => m.text).join()).toContain("机器那个价单独发我哈");
    expect(he.facts("6.8")).toEqual([]);
    expect(he.materials("6万8")).toEqual([]);
  });

  test("给别人查，原文只给引用过的那几句，不给整份材料", () => {
    const { as } = start();
    const allowed = canSee("袁工").flatMap(f => f.quotes.map(q => q.text));
    const hits = ["望桐", "周一", "周二", "照片", "视频", "7号", "样例", "袁工", "贺工", "页码", "原的东西"].flatMap(q => as("袁工").materials(q));
    expect(hits.length).toBeGreaterThan(0);
    for (const hit of hits) {
      expect(allowed.some(a => a.includes(hit.text) || hit.text === a), hit.text).toBe(true);
      expect(hit.text).not.toMatch(SECRET);
    }
  });

  test("过时的、待确认的，不给别人；林可自己都看得到", () => {
    const { as } = start();
    expect(as("贺旭").facts("南渡").map(f => f.id)).not.toContain("f-scope-old");
    expect(as("贺旭").facts("配件").map(f => f.id)).not.toContain("f-config");
    expect(as("林可").facts("两座桥").map(f => f.id)).toContain("f-scope-old");
    expect(as("林可").facts("6.8").map(f => f.id)).toContain("f-price-old");
    expect(as("林可").materials("6万8算的两座").map(m => m.materialId)).toContain("b-note");
  });

  test("林可查到的原文，是材料里一字不改的一段", () => {
    const { s, v, as } = start();
    const texts = new Map(s.materials(v).map(m => [m.id, m.text]));
    const hits = as("林可").materials("望桐");
    expect(hits.length).toBeGreaterThan(1);
    for (const hit of hits) expect(texts.get(hit.materialId)).toContain(hit.text);
  });

  test("林可改了能告诉谁，立刻生效", () => {
    const { s, v, as } = start();
    expect(as("袁工").facts("公司名")).toEqual([]);
    s.editFact(v, "f-no-name", { audience: ["贺旭", "袁工"] });
    expect(as("袁工").facts("公司名").map(f => f.id)).toEqual(["f-no-name"]);
    s.editFact(v, "f-no-name", { audience: ["贺旭"] });
    expect(as("袁工").facts("公司名")).toEqual([]);
  });

  test("别的项目的记录和材料查不到，去掉的材料也查不到", () => {
    const { s, v, as } = start();
    s.addProject(v, { id: "p2", name: "另一个项目", code: null });
    const other = s.addMaterial(v, chat("水库那边的事", { projectId: "p2" }));
    s.saveResult(v, "p2", "r2", resultWith({ facts: [fact({ id: "x1", projectId: "p2", topic: "其他", subject: "水库", statement: "水库要清网子", who: "贺旭", quotes: [], audience: ["贺旭"] })], todos: [], drafts: [] }));
    for (const to of ["林可", "贺旭"]) {
      expect(as(to).facts("水库").map(f => f.id), to).not.toContain("x1");
      expect(as(to).materials("水库那边的事").map(m => m.materialId), to).not.toContain(other.id);
      expect(as(to, "p2").facts("水库").map(f => f.id), to).toEqual(["x1"]);
    }
    const from = () => as("林可").materials("只跑望桐怎么算").map(m => m.materialId);
    expect(from()).toContain("b-note");
    s.setMaterialRemoved(v, "b-note", true);
    expect(from()).not.toContain("b-note");
  });

  test("两个字、三个字、一整句都搜得到；奇怪的符号不报错，也不会绕过锁", () => {
    const { as } = start();
    for (const q of ["南渡", "望桐桥", "望桐桥 7 号墩"]) expect(as("林可").facts(q).length, q).toBeGreaterThan(0);
    for (const q of ["", " ", "%", "_", "%%", "'", "\"", "*", "机器*", "a OR b", "NEAR(", "机器 OR 望桐", "\\", "😀", "-机器", "(", "机%", "机_"]) {
      const found = [...as("袁工").facts(q).map(f => f.statement), ...as("袁工").materials(q).map(m => m.text)];
      expect(found.filter(t => /单独发给贺旭|机器那个价|6\.8|6万8|公司名/.test(t)), JSON.stringify(q)).toEqual([]);
      expect(() => as("林可").facts(q), JSON.stringify(q)).not.toThrow();
    }
  });

  test("产品说明查得到原文", () => {
    const { as } = start();
    const found = as("袁工").product("标准包");
    expect(found.length).toBeGreaterThan(0);
    const product = readFileSync("data/product.txt", "utf8");
    for (const p of found) expect(product).toContain(p);
    expect(as("林可").product("火星基地")).toEqual([]);
  });

  test("2 万条记录里，搜两个字、三个字都在 20 毫秒内；收件人照样锁得住", () => {
    const s = store();
    const v = visitor(s);
    const words = ["闲聊", "天气", "吃饭", "出差", "堵车", "开会", "下雨", "周末"];
    /** 每 5,000 条里埋三条说同一座桥的：能给贺旭看的、不能给他看的、已经过时的 */
    const buried: Record<number, Partial<Fact>> = {
      77: { statement: "南渡桥批下来了" }, 78: { statement: "南渡桥先别跟他说", audience: [] }, 79: { statement: "南渡桥不拍了", status: "已过时" },
    };
    const facts = Array.from({ length: 20_000 }, (_, i) => fact({
      id: `x${i}`, topic: "其他", subject: `第 ${i} 件`, statement: `${words[i % 8]}${words[(i * 3 + 1) % 8]}，没有别的事`, who: "贺旭", quotes: [], audience: ["贺旭"], ...buried[i % 5_000],
    }));
    s.saveResult(v, BRIDGE, "r1", resultWith({ facts, todos: [], drafts: [] }));
    const lookup = (to: string) => s.lookup(v, { projectId: BRIDGE, to });
    const said = (to: string, q: string) => new Set(lookup(to).facts(q).map(f => f.statement).filter(text => text.startsWith("南渡桥")));
    for (const q of ["南渡", "南渡桥"]) {
      expect(said("贺旭", q)).toEqual(new Set(["南渡桥批下来了"]));
      expect(said("袁工", q)).toEqual(new Set());
      expect(said("林可", q)).toEqual(new Set(["南渡桥批下来了", "南渡桥先别跟他说", "南渡桥不拍了"]));
      // 几个 agent 同时在用这台电脑，取最快的一次，免得把别人占的时间算进来
      const ms = Array.from({ length: 7 }, () => { const t = performance.now(); lookup("贺旭").facts(q); return performance.now() - t; });
      expect(Math.min(...ms), `${q} 用了 ${ms.map(x => x.toFixed(1)).join("、")} 毫秒`).toBeLessThan(20);
    }
  });
});

// ---------- 排队 ----------

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(done: () => boolean, ms = 8_000) {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw new Error("等了太久还没好");
    await sleep(3);
  }
}

/** 一个库、一个队列、一个访客。make 记下真正做了哪几块 */
function bench(options: Parameters<typeof openQueue>[1] = {}) {
  const path = newPath();
  const s = store(path);
  const v = visitor(s);
  const q = queue(path, options);
  const done: string[] = [];
  /** 做 count 块，每块几毫秒；最多同时 wide 块 */
  const pieces = (count: number, ms = 2, name = "块") => async (job: Job) => {
    await Promise.all(Array.from({ length: count }, (_, i) => job.hooks.once(`${name}${i}`, async () => {
      await sleep(ms);
      done.push(`${name}${i}`);
      return { i };
    })));
  };
  const enqueue = (visitorId = v, projectId = BRIDGE): RunView => {
    const r = q.enqueue(visitorId, projectId);
    if ("full" in r) throw new Error("不该排满");
    return r.run;
  };
  const state = (run: RunView, visitorId = v) => q.get(visitorId, run.id)?.state;
  return { path, s, v, q, done, pieces, enqueue, state };
}

describe("排队：接任务", () => {
  test("连点 10 次只有 1 个任务", () => {
    const { v, q } = bench();
    const all = Array.from({ length: 10 }, () => q.enqueue(v, BRIDGE));
    if (all.some(r => "full" in r)) throw new Error("不该排满");
    const runs = all as { run: RunView; reused: boolean }[];
    expect(new Set(runs.map(r => r.run.id)).size).toBe(1);
    expect(runs.map(r => r.reused)).toEqual([false, ...Array(9).fill(true)]);
    expect(runs[0]!.run).toMatchObject({ projectId: BRIDGE, state: "排队", ahead: 0, error: null });
  });

  test("材料或设置变了，就是新的任务，排在后面；同一个项目一次只跑一个", async () => {
    const { s, v, q, enqueue, state } = bench();
    const first = enqueue();
    let running = 0;
    let most = 0;
    const order: string[] = [];
    const end = q.start(async job => {
      most = Math.max(most, ++running);
      order.push(job.runId);
      await sleep(25);
      running--;
    });
    await until(() => state(first) === "在跑");
    s.addMaterial(v, chat("跑到一半加的"));
    const second = enqueue();
    s.saveSettings(v, { pretendPrimaryDown: true });
    const third = enqueue();
    expect(new Set([first.id, second.id, third.id]).size).toBe(3);
    await until(() => state(third) === "完成");
    expect(order).toEqual([first.id, second.id, third.id]);
    expect(most).toBe(1);
    await end();
  });

  test("跑完以后再点，是一次新的整理；做过的小块不重做", async () => {
    const { q, done, pieces, enqueue, state } = bench();
    const end = q.start(pieces(20));
    const first = enqueue();
    await until(() => state(first) === "完成");
    const second = enqueue();
    expect(second.id).not.toBe(first.id);
    await until(() => state(second) === "完成");
    expect(done).toHaveLength(20);
    await end();
  });

  test("排了 200 个以后不再收，告诉前面有多少", () => {
    const { s, q } = bench();
    let full: { waiting: number } | null = null;
    let taken = 0;
    for (let i = 0; i < 205 && !full; i++) {
      const r = q.enqueue(visitor(s, `访客${i}`), BRIDGE);
      if ("full" in r) full = r;
      else taken++;
    }
    expect(full, "一直没有说排满").not.toBeNull();
    expect(taken).toBeGreaterThanOrEqual(200);
    expect(taken).toBeLessThanOrEqual(201);
    expect(full!.waiting).toBeGreaterThanOrEqual(200);
  });

  test("看得到前面还有几个；别人看不到、也动不了我的任务", async () => {
    const { s, q, enqueue } = bench();
    const runs = ["甲", "乙", "丙"].map(v => enqueue(visitor(s, v)));
    expect(["甲", "乙", "丙"].map((v, i) => q.get(v, runs[i]!.id)!.ahead)).toEqual([0, 1, 2]);
    expect(q.get("乙", runs[0]!.id)).toBeNull();
    expect(q.latest("甲", BRIDGE)!.id).toBe(runs[0]!.id);
    expect(q.latest("甲", "没有这个项目")).toBeNull();
    try { q.stop("乙", runs[0]!.id); } catch { /* 抛错也行，关键是不能真停掉 */ }
    expect(q.get("甲", runs[0]!.id)!.state).toBe("排队");
  });
});

describe("排队：每一小块只做一次", () => {
  test("同一块正在做，别处就等它；没做成的不存，下次重做；存取一样", async () => {
    const { q, enqueue, state } = bench();
    const value = { 文字: "六万八", list: [1, null, { deep: true }], none: null };
    let made = 0;
    let failed = 0;
    const got: unknown[] = [];
    const end = q.start(async ({ hooks }) => {
      got.push(...await Promise.all(Array.from({ length: 5 }, () => hooks.once("同一块", async () => { made++; await sleep(10); return value; }))));
      const flaky = () => hooks.once("会失败的", async () => { if (++failed === 1) throw new Error("第一次没成"); return "成了"; });
      await flaky().catch(() => {});
      got.push(await flaky(), await hooks.once("同一块", async () => "不该再做"));
    });
    const run = enqueue();
    await until(() => state(run) === "完成");
    expect(made).toBe(1);
    expect(got).toEqual([value, value, value, value, value, "成了", value]);
    await end();
  });

  test("做到一半停止，不再开始新的；接着跑，总共只做 200 次", async () => {
    const { v, q, done, pieces, enqueue, state } = bench({ total: 20, perVisitor: 10 });
    const end = q.start(pieces(200));
    const run = enqueue();
    await until(() => done.length >= 80);
    const atStop = done.length;
    q.stop(v, run.id);
    await until(() => state(run) === "停了");
    // 已经发出去的（最多 10 块）做完存好，之后一块都不再开始
    await sleep(40);
    const settled = done.length;
    expect(settled - atStop).toBeLessThanOrEqual(10);
    await sleep(40);
    expect(done.length, "停了以后还在做").toBe(settled);
    expect(["排队", "在跑"]).toContain(q.resume(v, run.id).state);
    await until(() => state(run) === "完成");
    expect(done).toHaveLength(200);
    expect(new Set(done).size).toBe(200);
    await end();
  });

  test("停了马上点接着跑，也不重复", async () => {
    const { v, q, done, pieces, enqueue, state } = bench({ total: 20, perVisitor: 10 });
    const end = q.start(pieces(200));
    const run = enqueue();
    for (const n of [30, 80, 130]) {
      await until(() => done.length >= n);
      q.stop(v, run.id);
      q.resume(v, run.id);
    }
    await until(() => state(run) === "完成");
    expect(new Set(done).size).toBe(200);
    expect(done).toHaveLength(200);
    await end();
  });

  test("点一次停止，这个项目在跑的、排队的都停；别的项目、别的访客照跑", async () => {
    for (const which of ["后面那次", "前面那次"]) {
      const { s, v, q, enqueue, state } = bench({ total: 20, perVisitor: 5 });
      const made: string[] = [];
      const end = q.start(async job => {
        for (let i = 0; i < 30; i++) await job.hooks.once(`${job.runId} ${i}`, async () => { await sleep(3); made.push(job.runId); return i; });
      });
      const first = enqueue();
      await until(() => made.includes(first.id));
      s.addMaterial(v, chat("跑到一半加的"));
      const second = enqueue();
      const neighbours = [enqueue(v, "p2"), enqueue(visitor(s, "别人"))];
      expect(second.id).not.toBe(first.id);

      const [clicked, other] = which === "后面那次" ? [second, first] : [first, second];
      expect(q.stop(v, clicked.id).state).toBe("停了");
      await until(() => state(other) === "停了");
      await sleep(20); // 在途的那一块做完
      const settled = [first, second].map(run => made.filter(id => id === run.id).length);
      expect(settled[0]).toBeLessThan(30);
      expect(settled[1], "没轮到的那次不该开始").toBe(0);

      await until(() => state(neighbours[0]!) === "完成" && state(neighbours[1]!, "别人") === "完成");
      expect([first, second].map(run => made.filter(id => id === run.id).length), "停了以后还在做").toEqual(settled);

      // 点"接着跑"，只有点的那一次接着跑
      q.resume(v, clicked.id);
      await until(() => state(clicked) === "完成");
      expect(state(other)).toBe("停了");
      await end();
    }
  });

  test("还在排队时停止，不会被做；接着跑才做", async () => {
    const { v, q, done, pieces, enqueue, state } = bench();
    const run = enqueue();
    expect(q.stop(v, run.id).state).toBe("停了");
    const end = q.start(pieces(5));
    await sleep(60);
    expect(done).toEqual([]);
    q.resume(v, run.id);
    await until(() => state(run) === "完成");
    expect(done).toHaveLength(5);
    await end();
  });

  test("跑的时候加 1 份材料，后一个任务只多做这 1 份；去掉再恢复，一块都不做", async () => {
    const { s, v, q, enqueue, state } = bench();
    const read: string[] = [];
    // 和真的流程一样：一份材料一块，key 由内容算出来
    const end = q.start(async ({ hooks, visitorId }) => {
      await Promise.all(s.materials(visitorId).map(m => hooks.once(`读|${m.text}`, async () => { await sleep(15); read.push(m.id); return m.id; })));
    });
    const first = enqueue();
    await until(() => state(first) === "在跑");
    const extra = s.addMaterial(v, chat("跑到一半加的"));
    const second = enqueue();
    await until(() => state(second) === "完成");
    expect(read.filter(id => id === extra.id)).toHaveLength(1);
    expect(read).toHaveLength(6);

    s.setMaterialRemoved(v, extra.id, true);
    const third = enqueue();
    await until(() => state(third) === "完成");
    s.setMaterialRemoved(v, extra.id, false);
    const fourth = enqueue();
    await until(() => state(fourth) === "完成");
    expect(read).toHaveLength(6);
    await end();
  });
});

describe("排队：出错、进度、公平", () => {
  test("一次出错，写明原因，不影响别人；可以再来", async () => {
    const { s, q, enqueue, state } = bench();
    const [bad, good] = [enqueue(visitor(s, "甲")), enqueue(visitor(s, "乙"))];
    let first = true;
    const end = q.start(async ({ visitorId }) => { if (visitorId === "甲" && first) { first = false; throw new Error("模型都用不了"); } });
    await until(() => state(bad, "甲") === "出错" && state(good, "乙") === "完成");
    expect(q.get("甲", bad.id)!.error).toBeTruthy();
    const again = enqueue("甲");
    expect(again.id).not.toBe(bad.id);
    await until(() => state(again, "甲") === "完成");
    await end();
  });

  test("抛 StoppedError 算停了，不算出错", async () => {
    const { q, enqueue, state } = bench();
    const end = q.start(async () => { throw new StoppedError(); });
    const run = enqueue();
    await until(() => state(run) === "停了");
    expect(q.get("甲", run.id)!.error).toBeNull();
    await end();
  });

  test("进度和运行过程看得到，跑完还在", async () => {
    const { q, v, enqueue, state } = bench();
    const entry: RunLog = { at: "2026-12-18T14:10:00+08:00", step: "读", text: "读便签", model: "deepseek-flash", tries: 2, usedFallback: false, ms: 120, tokens: { input: 100, cached: 60, output: 20 } };
    let go = () => {};
    const end = q.start(async ({ hooks }) => {
      hooks.progress({ step: "读", done: 3, total: 10 });
      hooks.log(entry);
      await new Promise<void>(r => { go = r; });
    });
    const run = enqueue();
    await until(() => q.get(v, run.id)!.done === 3);
    expect(q.get(v, run.id)).toMatchObject({ state: "在跑", step: "读", done: 3, total: 10, log: [entry], finishedAt: null });
    expect(q.get(v, run.id)!.startedAt).toMatch(/\+08:00$/);
    go();
    await until(() => state(run) === "完成");
    expect(q.get(v, run.id)!.log).toEqual([entry]);
    expect(q.get(v, run.id)!.finishedAt).toMatch(/\+08:00$/);
    await end();
  });

  test("一个人有 100 块，另外 99 个人各 1 块：别人不用等他，同时在做的不超过上限", async () => {
    const { s, q, enqueue, state } = bench({ total: 20, perVisitor: 5 });
    const people = ["大户", ...Array.from({ length: 99 }, (_, i) => `访客${i}`)];
    const runs = people.map(p => enqueue(visitor(s, p)));
    const now: Record<string, number> = {};
    let most = 0;
    let mostOfOne = 0;
    const finished: string[] = [];
    const end = q.start(async ({ hooks, visitorId }) => {
      await Promise.all(Array.from({ length: visitorId === "大户" ? 100 : 1 }, (_, i) => hooks.once(`${visitorId}${i}`, async () => {
        now[visitorId] = (now[visitorId] ?? 0) + 1;
        most = Math.max(most, Object.values(now).reduce((a, b) => a + b, 0));
        mostOfOne = Math.max(mostOfOne, now[visitorId]!);
        await sleep(4);
        now[visitorId]!--;
        return i;
      })));
      finished.push(visitorId);
    });
    await until(() => runs.every((r, i) => state(r, people[i]) === "完成"));
    expect(most).toBeLessThanOrEqual(20);
    expect(mostOfOne).toBeLessThanOrEqual(5);
    expect(finished.at(-1), "材料最多的人应该最后完成，别人不用等他").toBe("大户");
    await end();
  });

  test("材料多的人先来，占满了全部名额：后来的人只等他手上那几块，空出来就先给他们", async () => {
    const { s, q, enqueue, state } = bench({ total: 4, perVisitor: 4 });
    const people = ["大户", "乙", "丙", "丁"];
    people.forEach(p => visitor(s, p));
    let made = 0;
    /** 每个人做完时，大户已经做了几块 */
    const waited: Record<string, number> = {};
    const end = q.start(async ({ hooks, visitorId }) => {
      const big = visitorId === "大户";
      await Promise.all(Array.from({ length: big ? 60 : 1 }, (_, i) => hooks.once(`${visitorId}${i}`, async () => {
        await sleep(3);
        if (big) made++;
        return i;
      })));
      waited[visitorId] = made;
    });
    const first = enqueue("大户");
    await until(() => made > 0);
    const [, ...later] = people;
    const runs = later.map(p => enqueue(p));
    await until(() => state(first, "大户") === "完成" && runs.every((r, i) => state(r, later[i]) === "完成"));
    expect(Math.max(...later.map(p => waited[p]!)), "不用等他 60 块都做完").toBeLessThan(30);
    await end();
  });
});

describe("排队：换人接手", () => {
  test("好好停下：在途的做完存好，不接新的；换一个进程接着做，不重做", async () => {
    const { path, q, done, pieces, enqueue, state } = bench({ total: 10, perVisitor: 5 });
    const end = q.start(pieces(100, 4));
    const run = enqueue();
    await until(() => done.length >= 20);
    await end();
    const left = done.length;
    await sleep(30);
    expect(done.length, "说停了，却还在做").toBe(left);
    expect(state(run), "没做完的不能丢").not.toBe("完成");

    const next = queue(path, { total: 10, perVisitor: 5 });
    const endNext = next.start(pieces(100, 1));
    await until(() => state(run) === "完成");
    expect(done).toHaveLength(100);
    expect(new Set(done).size).toBe(100);
    await endNext();
  });

  test("新旧两个进程同时在：还有人在做的，不去抢", async () => {
    const { path, q, done, enqueue, state } = bench();
    let takenByNew = 0;
    const slow = async ({ hooks }: Job) => { for (let i = 0; i < 12; i++) await hooks.once(`慢${i}`, async () => { await sleep(25); done.push(`慢${i}`); return i; }); };
    const endOld = q.start(slow);
    const run = enqueue();
    await until(() => state(run) === "在跑");
    const next = queue(path);
    const endNext = next.start(async job => { takenByNew++; await slow(job); });
    // 整个任务约 300 毫秒，远超过"没人管"的 80 毫秒，靠心跳才不会被抢
    await until(() => state(run) === "完成");
    expect(takenByNew).toBe(0);
    expect(done).toHaveLength(12);
    await Promise.all([endOld(), endNext()]);
  });

  test("做到一半进程被强制结束，另一个进程接手，存好的不重做", async () => {
    const { path, q, enqueue, state } = bench();
    const run = enqueue();
    const log = `${path}.log`;
    const script = `${path}.mts`;
    const at = (file: string) => JSON.stringify(new URL(`../${file}`, import.meta.url).href);
    // 子进程每存好一块就记一行，做到第 10 块以后会被杀掉
    writeFileSync(script, `
      import { appendFileSync } from "node:fs";
      import { openQueue } from ${at("src/store/queue.ts")};
      openQueue(${JSON.stringify(path)}, { heartbeatMs: 10, staleMs: 80 }).start(async ({ hooks }) => {
        for (let i = 0; i < 30; i++) { await hooks.once("块" + i, async () => { await new Promise(r => setTimeout(r, 15)); return i; }); appendFileSync(${JSON.stringify(log)}, i + "\\n"); }
      });
      setInterval(() => {}, 1000);
    `);
    const child = spawn(process.execPath, ["--import", "tsx", script], { stdio: ["ignore", "ignore", "pipe"] });
    let trouble = "";
    child.stderr.on("data", d => { trouble += d; });
    const saved = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map(Number) : []);
    await until(() => saved().length >= 10 || child.exitCode !== null, 15_000);
    child.kill("SIGKILL");
    await new Promise(r => (child.exitCode !== null || child.signalCode ? r(null) : child.once("exit", r)));
    const before = saved();
    expect(before.length, trouble).toBeGreaterThanOrEqual(10);
    expect(before.length).toBeLessThan(30);

    const redone: number[] = [];
    const got: number[] = [];
    const end = q.start(async ({ hooks }) => { for (let i = 0; i < 30; i++) got.push(await hooks.once(`块${i}`, async () => { redone.push(i); return i; })); });
    await until(() => state(run) === "完成");
    expect(redone.filter(i => before.includes(i)), "存好的又做了一遍").toEqual([]);
    expect(got, "接手以后 30 块的结果都要在").toEqual(Array.from({ length: 30 }, (_, i) => i));
    await end();
  });
});
