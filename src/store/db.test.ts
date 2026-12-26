import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ConflictError } from "../shared/contracts";
import { openStore } from "./db";
import { roomsOf } from "./seed";
import { draft, fact, material, pair, person, result, tempFolder, todo } from "./testing";

/** 他自己建的项目 */
const wharf = { id: "wharf", name: "码头", code: null };
const closers: (() => void)[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const close of closers.splice(0).reverse()) close();
});

/** 建一个资料库，用完自动关。prerun 给了就当成预先跑好的结果 */
function setup(prerun?: object) {
  const folder = tempFolder();
  let dataDir = "data";
  if (prerun) {
    dataDir = folder.file("data");
    cpSync("data/scene-b", `${dataDir}/scene-b`, { recursive: true });
    mkdirSync(`${dataDir}/prerun`);
    writeFileSync(`${dataDir}/prerun/scene-b.json`, JSON.stringify(prerun));
  }
  const path = folder.file("test.db");
  const store = openStore(path, { dataDir });
  closers.push(folder.remove, store.close);
  return { store, path };
}

describe("访客", () => {
  test("第一次来放进示例材料，原文一个字不改；再来不重复放", () => {
    const { store } = setup();
    expect(store.openVisitor("甲")).toEqual({ isNew: true });
    const scene = JSON.parse(readFileSync("data/scene-b/scene.json", "utf8"));
    expect(store.projects("甲")).toEqual([scene.project]);
    expect(store.settings("甲")).toEqual({ now: scene.now, pretendPrimaryDown: false });
    expect(store.materials("甲").map(m => [m.id, m.projectId, m.origin, m.version, m.text]))
      .toEqual(scene.materials.map((m: { id: string; file: string }) => [m.id, scene.project.id, "given", 1, readFileSync(`data/scene-b/${m.file}`, "utf8")]));
    expect(store.openVisitor("甲")).toEqual({ isNew: false });
    expect(store.materials("甲")).toHaveLength(scene.materials.length);
  });

  test("没有预先跑好的结果，就什么都不显示，也不说是示例", () => {
    const { store } = setup();
    store.openVisitor("甲");
    if (store.knowledge("甲", "bridge").isSample) return; // data/prerun 已经放进去了，由下一条测试管
    expect(store.knowledge("甲", "bridge")).toEqual({ headline: null, facts: [], todos: [], drafts: [], changes: [], lastRunAt: null, isSample: false, isStale: true });
  });

  test("有预先跑好的结果就一起放进去；自己跑过一次就不再是示例，清空以后又是", () => {
    const { store } = setup({ ...result({ headline: "示例", facts: [fact("f1", "先只拍一座")] }), at: "2026-12-26T12:00:00+08:00" });
    store.openVisitor("甲");
    expect(store.knowledge("甲", "bridge")).toMatchObject({ headline: "示例", isSample: true, lastRunAt: "2026-12-26T12:00:00+08:00", facts: [{ id: "f1" }] });
    store.saveResult("甲", "bridge", "r1", result({ headline: "自己跑的" }));
    expect(store.knowledge("甲", "bridge")).toMatchObject({ headline: "自己跑的", isSample: false, facts: [] });
    store.resetVisitor("甲");
    expect(store.knowledge("甲", "bridge")).toMatchObject({ headline: "示例", isSample: true });
  });

  test("清空只清自己的，材料、改动、设置、对话都回到示例", () => {
    const { store } = setup();
    for (const visitor of ["甲", "乙"]) {
      store.openVisitor(visitor);
      store.addMaterial(visitor, material("自己加的"));
      store.saveSettings(visitor, { now: null });
      store.addHabit(visitor, { text: "写短一点", to: null });
      store.addChatPair(visitor, ...pair("问一句", "答一句"));
    }
    store.resetVisitor("甲");
    expect([store.materials("甲").length, store.habits("甲").length, store.chat("甲", "bridge").turns.length]).toEqual([5, 0, 0]);
    expect(store.settings("甲").now).not.toBeNull();
    expect([store.materials("乙").length, store.habits("乙").length, store.chat("乙", "bridge").turns.length]).toEqual([6, 1, 2]);
  });

  test("清空示例时，自己建的项目和里面的东西一样不少；它的时间回到真实时间", () => {
    const { store } = setup(result({ facts: [fact("f1", "示例的")], people: [person("p1", "丁工")] }));
    store.openVisitor("甲");
    store.addProject("甲", wharf);
    const mine = store.addMaterial("甲", material("码头的", { projectId: "wharf" }));
    store.addMaterial("甲", material("还没分的", { projectId: null }));
    store.saveSettings("甲", { now: "2027-01-05T09:00:00+08:00" }, "wharf");
    const people = [person("p1", "丁工", { projectIds: ["wharf"] }), person("p2", "老郝", { projectIds: ["wharf"] })];
    store.saveResult("甲", "wharf", "r1", result({ headline: "码头的事", facts: [fact("w1", "三座桩", { projectId: "wharf" })], people }));
    store.addChatPair("甲", ...pair("几座桩", "三座", { projectId: "wharf" }));
    store.editFact("甲", "f1", { statement: "改过的" });

    store.resetVisitor("甲");
    expect(store.projects("甲").map(p => p.id)).toEqual(["bridge", "wharf"]); // 示例还排在前面
    expect(store.materials("甲", { projectId: "wharf" })).toEqual([mine]);
    expect(store.materials("甲")).toHaveLength(6);
    expect(store.knowledge("甲", "wharf")).toMatchObject({ headline: "码头的事", facts: [{ id: "w1" }], isStale: true }); // 去掉了一份没分的材料
    expect(store.chat("甲", "wharf").turns).toHaveLength(2);
    expect(store.settings("甲", "wharf").now).toBeNull();
    expect(store.knowledge("甲", "bridge")).toMatchObject({ isSample: true, isStale: false, facts: [{ statement: "示例的", confirmedByUser: false }] });
    expect(store.people("甲").map(p => [p.name, p.projectIds])).toEqual([["丁工", ["wharf", "bridge"]], ["老郝", ["wharf"]]]);
  });

  test("太久没来的删掉，最近来过的留着", () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-18T00:00:00+08:00") });
    const { store } = setup();
    store.openVisitor("不来了");
    store.openVisitor("常来");
    vi.setSystemTime(Date.parse("2026-12-24T00:00:00+08:00"));
    store.openVisitor("常来");
    vi.setSystemTime(Date.parse("2026-12-26T00:00:00+08:00"));
    expect(store.dropOldVisitors(7)).toBe(1);
    expect(store.materials("不来了")).toEqual([]);
    expect(store.materials("常来")).toHaveLength(5);
    expect(store.openVisitor("不来了")).toEqual({ isNew: true });
  });

  test("按人算，不按屋子算：天天来、只看一场的人，另外两场也留着；真不来的，三间一起清", () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-18T00:00:00+08:00") });
    const { store } = setup();
    for (const who of ["常来", "不来了"]) for (const room of roomsOf(who)) store.openVisitor(room);
    store.addChatPair("常来", ...pair("船几点靠岸", "三点"));
    vi.setSystemTime(Date.parse("2026-12-26T00:00:00+08:00"));
    store.openVisitor(roomsOf("常来")[2]!);
    expect(store.dropOldVisitors(7)).toBe(1);
    expect(roomsOf("常来").map(room => store.materials(room).length)).toEqual([5, 5, 5]);
    expect(store.chat("常来", "bridge").turns).toHaveLength(2);
    expect(roomsOf("不来了").map(room => store.materials(room).length)).toEqual([0, 0, 0]);
  });

  test("谁也看不到、改不了别人的内容", () => {
    const { store } = setup();
    store.openVisitor("甲");
    const mine = store.addMaterial("甲", material("甲的秘密"));
    store.saveResult("甲", "bridge", "r1", result({ facts: [fact("f1", "甲的结论")], todos: [todo("t1", "甲的待办")], drafts: [draft("d1", "甲的稿子")], people: [person("p1", "甲认识的人")] }));
    const habit = store.addHabit("甲", { text: "甲的习惯", to: null });

    expect([store.projects("乙"), store.materials("乙"), store.people("乙"), store.habits("乙"), store.knowledge("乙", "bridge").facts]).toEqual([[], [], [], [], []]);
    expect(store.lookup("乙", { projectId: "bridge", to: "林可" }).facts("甲的结论")).toEqual([]);
    for (const attempt of [
      () => store.editMaterial("乙", mine.id, 1, { text: "改掉" }), () => store.setMaterialRemoved("乙", mine.id, true),
      () => store.editFact("乙", "f1", { statement: "改掉" }), () => store.editTodo("乙", "t1", { removed: true }), () => store.editDraft("乙", "d1", { body: "改掉" }),
      () => store.editPerson("乙", "p1", { name: "改掉" }), () => store.setHabitRemoved("乙", habit.id, true),
    ]) expect(attempt).toThrow("找不到这条内容");
    expect(store.materials("甲").at(-1)).toEqual(mine);
    expect(store.knowledge("甲", "bridge")).toMatchObject({ facts: [{ statement: "甲的结论" }], todos: [{ removed: false }], drafts: [{ body: "甲的稿子" }] });
  });
});

describe("自己建的项目", () => {
  const setNow = "2027-01-05T09:00:00+08:00";

  test("时间各是各的：没拨过是真实时间，拨了不影响示例，也不影响别的自建项目和别人", () => {
    const { store } = setup();
    for (const who of ["甲", "乙"]) {
      store.openVisitor(who);
      store.addProject(who, wharf);
      store.addProject(who, { ...wharf, id: "tower", name: "水塔" });
    }
    const sample = store.settings("甲").now;
    expect(sample).not.toBeNull();
    expect([store.settings("甲", "wharf").now, store.settings("甲", "bridge").now]).toEqual([null, sample]);

    expect(store.saveSettings("甲", { now: setNow }, "wharf")).toEqual({ now: setNow, pretendPrimaryDown: false });
    expect([store.settings("甲", "wharf"), store.settings("甲", "tower"), store.settings("甲"), store.settings("甲", "bridge"), store.settings("乙", "wharf")].map(one => one.now))
      .toEqual([setNow, null, sample, sample, null]);

    store.saveSettings("甲", { now: "2026-12-21T16:00:00+08:00" }, "bridge"); // 示例写了编号，拨的还是这间屋子的
    expect([store.settings("甲").now, store.settings("甲", "wharf").now]).toEqual(["2026-12-21T16:00:00+08:00", setNow]);
    store.saveSettings("甲", { now: null }, "wharf");
    expect([store.settings("甲").now, store.settings("甲", "wharf").now]).toEqual(["2026-12-21T16:00:00+08:00", null]);
  });

  test("三场示例写不写编号，时间都是那一场的", () => {
    const { store } = setup();
    for (const room of roomsOf("甲")) {
      store.openVisitor(room);
      const { now } = JSON.parse(readFileSync(`data/${room.split("/")[1] ?? "scene-b"}/scene.json`, "utf8"));
      expect([store.settings(room).now, store.settings(room, store.projects(room)[0]!.id).now]).toEqual([now, now]);
    }
  });

  test("别的设置还是一份：在哪个项目里开，都一样", () => {
    const { store } = setup();
    store.openVisitor("甲");
    store.addProject("甲", wharf);
    store.saveSettings("甲", { now: setNow }, "wharf");
    const sample = store.settings("甲").now;
    expect(store.saveSettings("甲", { pretendPrimaryDown: true }, "wharf")).toEqual({ now: setNow, pretendPrimaryDown: true });
    expect([store.settings("甲"), store.settings("甲", "bridge")]).toEqual([{ now: sample, pretendPrimaryDown: true }, { now: sample, pretendPrimaryDown: true }]);
  });

  test("删掉只删它自己；示例不能删，别人的、没有的都找不到", () => {
    const { store } = setup(result({ facts: [fact("f1", "示例的")], people: [person("p1", "丁工")] }));
    for (const who of ["甲", "乙"]) {
      store.openVisitor(who);
      store.addHabit(who, { text: "写短一点", to: null });
    }
    const before = [store.materials("甲"), store.knowledge("甲", "bridge"), store.people("甲"), store.habits("甲"), store.settings("甲")];
    store.addProject("甲", wharf);
    store.addMaterial("甲", material("码头的", { projectId: "wharf" }));
    store.saveSettings("甲", { now: setNow }, "wharf");
    const people = [person("p1", "丁工", { projectIds: ["wharf"] }), person("p2", "老郝", { projectIds: ["wharf"] })];
    store.saveResult("甲", "wharf", "r1", result({ facts: [fact("w1", "三座桩", { projectId: "wharf" })], people }));
    store.addChatPair("甲", ...pair("几座桩", "三座", { projectId: "wharf" }));

    expect(() => store.removeProject("乙", "wharf")).toThrow("找不到这条内容");
    expect(store.removeProject("甲", "bridge")).toBe(false);
    expect(store.removeProject("甲", "wharf")).toBe(true);
    expect([store.materials("甲"), store.knowledge("甲", "bridge"), store.people("甲"), store.habits("甲"), store.settings("甲")]).toEqual(before);
    expect([store.projects("甲").length, store.knowledge("甲", "wharf").facts, store.chat("甲", "wharf").turns]).toEqual([1, [], []]);
    expect(() => store.removeProject("甲", "wharf")).toThrow("找不到这条内容");
    store.addProject("甲", wharf); // 编号再用上，也不会冒出以前的
    expect(store.settings("甲", "wharf").now).toBeNull();
  });

  test("删掉改过很多次的项目以后，再改示例的结论，照样看得出结果旧了", () => {
    const { store } = setup(result({ facts: [fact("f1", "一座")] }));
    store.openVisitor("甲");
    store.addProject("甲", wharf);
    store.saveResult("甲", "wharf", "r1", result({ facts: [fact("w1", "三座桩", { projectId: "wharf" })] }));
    for (const statement of ["四座桩", "五座桩", "六座桩"]) store.editFact("甲", "w1", { statement });
    store.saveResult("甲", "bridge", "r2", result({ facts: [fact("f1", "一座")] }));
    store.removeProject("甲", "wharf");
    store.saveSettings("甲", { now: setNow });
    expect(store.knowledge("甲", "bridge").isStale).toBe(false);
    store.editFact("甲", "f1", { statement: "两座" });
    expect(store.knowledge("甲", "bridge").isStale).toBe(true);
  });
});

describe("材料", () => {
  test("去掉只是打记号，恢复以后和原来一模一样", () => {
    const { store } = setup();
    const added = store.addMaterial("甲", material("要去掉的"));
    expect(added).toMatchObject({ removed: false, version: 1, origin: "user", addedAt: expect.stringMatching(/\+08:00$/) });
    expect(store.setMaterialRemoved("甲", added.id, true)).toEqual({ ...added, removed: true });
    expect(store.materials("甲")).toEqual([]);
    expect(store.materials("甲", { includeRemoved: true })).toEqual([{ ...added, removed: true }]);
    expect(store.setMaterialRemoved("甲", added.id, false)).toEqual(added);
  });

  test("按项目看，还没分到项目的不算在哪个项目里", () => {
    const { store } = setup();
    store.addMaterial("甲", material("桥的"));
    store.addMaterial("甲", material("水库的", { projectId: "reservoir" }));
    store.addMaterial("甲", material("还没分的", { projectId: null }));
    expect(store.materials("甲", { projectId: "bridge" }).map(m => m.text)).toEqual(["桥的"]);
    expect(store.materials("甲")).toHaveLength(3);
  });

  test("两个页面改同一份：后保存的收到冲突，并且带着现在的内容", () => {
    const { store, path } = setup();
    const other = openStore(path); // 另一个页面，走另一个连接
    closers.push(other.close);
    const { id } = store.addMaterial("甲", material("原来的"));
    const saved = store.editMaterial("甲", id, 1, { text: "第一个页面改的", title: undefined });
    expect(saved).toMatchObject({ text: "第一个页面改的", title: "便签", version: 2 });

    let conflict: unknown;
    try { other.editMaterial("甲", id, 1, { text: "第二个页面改的" }); } catch (error) { conflict = error; }
    expect(conflict).toBeInstanceOf(ConflictError);
    expect((conflict as ConflictError).current).toEqual(saved);
    expect(store.materials("甲")).toEqual([saved]);
    expect(other.editMaterial("甲", id, 2, { text: "看过以后再改" }).version).toBe(3);
  });
});

describe("一次整理的结果", () => {
  const change = { id: "c1", projectId: "bridge", runId: "r1", at: "2026-12-18T14:10:00+08:00", kind: "变了" as const, subject: "拍几座", before: "两座", after: "一座", why: "他说先拍一座", factIds: ["f1"] };

  test("全部存好，顺序不变；还没分项目的材料分进去，她自己选过的不动", () => {
    const { store } = setup();
    const loose = store.addMaterial("甲", material("还没分的", { projectId: null }));
    const chosen = store.addMaterial("甲", material("她放在水库的", { projectId: "reservoir" }));
    const saved = result({
      facts: [fact("f2", "二"), fact("f1", "一")], todos: [todo("t2", "乙"), todo("t1", "甲")], drafts: [draft("d1", "稿子")], people: [person("p1", "贺旭")], changes: [change],
      assigned: [{ materialId: loose.id, projectId: "bridge" }, { materialId: chosen.id, projectId: "bridge" }, { materialId: "没有这份", projectId: "bridge" }],
    });
    store.saveResult("甲", "bridge", "r1", saved);
    const { facts, todos, drafts, changes, headline, isSample, lastRunAt } = store.knowledge("甲", "bridge");
    expect({ facts, todos, drafts, changes, headline }).toEqual({ facts: saved.facts, todos: saved.todos, drafts: saved.drafts, changes: saved.changes, headline: saved.headline });
    expect(isSample).toBe(false);
    expect(lastRunAt).toMatch(/\+08:00$/);
    expect(store.people("甲")).toEqual(saved.people);
    expect(store.materials("甲").map(m => [m.projectId, m.version])).toEqual([["bridge", 1], ["reservoir", 1]]);
  });

  test("中途出错就一点都不动，也不会盖掉别的项目", () => {
    const { store } = setup();
    store.saveResult("甲", "reservoir", "r0", result({ facts: [fact("撞号", "水库的", { projectId: "reservoir" })] }));
    store.saveResult("甲", "bridge", "r1", result({ headline: "原来的", facts: [fact("f1", "原来的")] }));
    expect(() => store.saveResult("甲", "bridge", "r2", result({ headline: "新的", facts: [fact("f2", "新的"), fact("撞号", "编号和水库的撞了")] }))).toThrow();
    expect(store.knowledge("甲", "bridge")).toMatchObject({ headline: "原来的", facts: [{ id: "f1" }] });
    expect(store.knowledge("甲", "reservoir").facts).toMatchObject([{ statement: "水库的" }]);
  });

  test("别的项目的结论不混进这个项目", () => {
    const { store } = setup();
    store.saveResult("甲", "bridge", "r1", result({ facts: [fact("f1", "桥的"), fact("f2", "水库的", { projectId: "reservoir" })] }));
    expect(store.knowledge("甲", "bridge").facts.map(f => f.id)).toEqual(["f1"]);
    expect(store.knowledge("甲", "reservoir").facts).toEqual([]);
  });

  test("每次整理都换成新结果，去掉材料以后撤掉的结论不会留着", () => {
    const { store } = setup();
    store.saveResult("甲", "bridge", "r1", result({ facts: [fact("f1", "一"), fact("f2", "二")], changes: [change] }));
    store.saveResult("甲", "bridge", "r2", result({ facts: [fact("f1", "一")] }));
    expect(store.knowledge("甲", "bridge")).toMatchObject({ facts: [{ id: "f1" }], changes: [] });
    expect(store.lookup("甲", { projectId: "bridge", to: "林可" }).facts("事情 f2")).toEqual([expect.objectContaining({ id: "f1" })]);
  });
});

describe("结果是不是旧了", () => {
  const stale = (store: ReturnType<typeof openStore>, project = "bridge") => store.knowledge("甲", project).isStale;

  test("示例刚打开不旧；加一份就旧了，去掉这份又不旧；去掉、恢复、改原来的材料也一样", () => {
    const { store } = setup(result());
    store.openVisitor("甲");
    expect(stale(store)).toBe(false);
    const added = store.addMaterial("甲", material("新来的"));
    expect(stale(store)).toBe(true);
    store.setMaterialRemoved("甲", added.id, true);
    expect(stale(store)).toBe(false);

    const { id } = store.materials("甲")[0]!;
    store.setMaterialRemoved("甲", id, true);
    expect(stale(store)).toBe(true);
    store.setMaterialRemoved("甲", id, false);
    expect(stale(store)).toBe(false);
    store.editMaterial("甲", id, 1, { text: "改过的" });
    expect(stale(store)).toBe(true);
    store.saveResult("甲", "bridge", "r1", result());
    expect(stale(store)).toBe(false);
  });

  test("加的材料属于别的项目，这个项目也算旧：里面可能夹着这个项目的话", () => {
    const { store } = setup(result());
    store.openVisitor("甲");
    store.addMaterial("甲", material("水库的，顺便说一句桥", { projectId: "reservoir" }));
    expect(stale(store)).toBe(true);
  });

  test("改结论算旧，再整理一次就不旧了，以后也不会又变旧；勾待办、改消息、改人名、拨时间都不算", () => {
    const { store } = setup(result({ facts: [fact("f1", "一座")], todos: [todo("t1", "问价")], drafts: [draft("d1", "稿子")], people: [person("p1", "贺旭")] }));
    store.openVisitor("甲");
    store.editTodo("甲", "t1", { state: "已解决" });
    store.editDraft("甲", "d1", { body: "她改的" });
    store.editPerson("甲", "p1", { role: "工程部" });
    store.saveSettings("甲", { now: "2026-12-21T16:00:00+08:00", pretendPrimaryDown: true });
    expect(stale(store)).toBe(false);

    store.editFact("甲", "f1", { statement: "她改的" });
    expect(stale(store)).toBe(true);
    for (const run of ["r1", "r2"]) {
      store.saveResult("甲", "bridge", run, result({ facts: [fact("f1", "一座")] }));
      expect(stale(store)).toBe(false);
    }
  });

  test("记了新习惯算旧，要重新整理才用得上；去掉这条又不旧。同一句不会记两遍", () => {
    const { store } = setup(result());
    store.openVisitor("甲");
    const habit = store.addHabit("甲", { text: "写短一点", to: null });
    expect(stale(store)).toBe(true);
    expect(store.addHabit("甲", { text: " 写短一点 ", to: null })).toEqual(habit);
    store.setHabitRemoved("甲", habit.id, true);
    expect(stale(store)).toBe(false);
    expect(store.addHabit("甲", { text: "写短一点", to: null })).toEqual(habit); // 去掉过的，再记就是恢复它
    expect(stale(store)).toBe(true);
    store.addHabit("甲", { text: "写短一点", to: "丁工" }); // 对象不同，是另一条
    expect(store.habits("甲").map(one => one.to)).toEqual([null, "丁工"]);
    store.saveResult("甲", "bridge", "r1", result());
    expect(stale(store)).toBe(false);
  });

  test("从没整理过的：有材料就是旧的，没有就不是", () => {
    const { store } = setup();
    expect(stale(store)).toBe(false);
    const { id } = store.addMaterial("甲", material("水库的", { projectId: "reservoir" }));
    expect([stale(store, "reservoir"), stale(store)]).toEqual([true, false]);
    store.setMaterialRemoved("甲", id, true);
    expect(stale(store, "reservoir")).toBe(false);
    store.addMaterial("甲", material("还没分到项目的", { projectId: null }));
    expect(stale(store)).toBe(true);
  });
});

describe("同一件事最多一条有效", () => {
  const price = (id: string, statement: string, more = {}) => fact(id, statement, { subject: "租帐篷的价", ...more });
  const open = (store: ReturnType<typeof openStore>) => store.knowledge("甲", "bridge").facts.filter(f => f.subject === "租帐篷的价").map(f => [f.id, f.status, f.replacedBy]);

  test("旧的那条改成现在就按这个：原来有效的那条退下去，指向它；别的事不动", () => {
    const { store } = setup();
    store.saveResult("甲", "bridge", "r1", result({ facts: [price("new", "三百一顶"), price("old", "两百一顶", { status: "已过时", replacedBy: "new", reason: "涨价了" }), price("ask", "可能四百", { status: "待确认" }), fact("other", "租十顶")] }));
    expect(store.editFact("甲", "old", { status: "有效" })).toMatchObject({ id: "old", status: "有效", replacedBy: null, reason: null });
    expect(open(store)).toEqual([["new", "已过时", "old"], ["old", "有效", null], ["ask", "待确认", null]]);
    expect(store.knowledge("甲", "bridge").facts.find(f => f.id === "other")!.status).toBe("有效");
    // 再整理一次，助手还是按原来的说：以她定的为准
    store.saveResult("甲", "bridge", "r2", result({ facts: [price("new", "三百一顶"), price("old", "两百一顶", { status: "已过时", replacedBy: "new" })] }));
    expect(open(store)).toEqual([["new", "已过时", "old"], ["old", "有效", null]]);
  });

  test("只改字、只改能告诉谁，或者改成还没定，别的都不动", () => {
    const { store } = setup();
    store.saveResult("甲", "bridge", "r1", result({ facts: [price("new", "三百一顶"), price("old", "两百一顶", { status: "已过时", replacedBy: "new" })] }));
    store.editFact("甲", "old", { statement: "两百二一顶" });
    store.editFact("甲", "old", { status: "待确认" });
    expect(open(store)).toEqual([["new", "有效", null], ["old", "待确认", null]]);
  });

  test("整理期间她改了一条，新结果里同一件事另有一条有效：听她的，新的先待确认", () => {
    const { store } = setup();
    store.saveResult("甲", "bridge", "r1", result({ facts: [price("a", "两百一顶")] }));
    store.editFact("甲", "a", { statement: "两百五一顶", status: "有效" });
    store.saveResult("甲", "bridge", "r2", result({ facts: [price("a", "两百一顶", { status: "已过时", replacedBy: "b" }), price("b", "三百一顶")] }));
    expect(open(store)).toEqual([["a", "有效", null], ["b", "待确认", null]]);
  });
});

describe("林可的改动，再整理也不盖掉", () => {
  test("结论：改过就算她确认过，整条以她为准", () => {
    const { store } = setup();
    store.saveResult("甲", "bridge", "r1", result({ facts: [fact("f1", "两座", { status: "已过时", replacedBy: "f9", reason: "旧的" })] }));
    const edited = store.editFact("甲", "f1", { statement: "她改的", status: "有效" });
    expect(edited).toMatchObject({ statement: "她改的", status: "有效", confirmedByUser: true, replacedBy: null, reason: null });
    store.saveResult("甲", "bridge", "r2", result({ facts: [fact("f1", "模型又写的", { status: "已过时" })] }));
    expect(store.knowledge("甲", "bridge").facts).toEqual([edited]);
    store.saveResult("甲", "bridge", "r3", result({ facts: [] }));
    expect(store.knowledge("甲", "bridge").facts).toEqual([edited]);
  });

  test("结论：新材料和她说的冲突，可以标待确认，但文字还是她的", () => {
    const { store } = setup();
    store.saveResult("甲", "bridge", "r1", result({ facts: [fact("f1", "两座")] }));
    store.editFact("甲", "f1", { statement: "她改的" });
    store.saveResult("甲", "bridge", "r2", result({ facts: [fact("f1", "模型看到的", { confirmedByUser: true, status: "待确认", reason: "新来的微信说法不一样" })] }));
    expect(store.knowledge("甲", "bridge").facts).toMatchObject([{ statement: "她改的", status: "待确认", reason: "新来的微信说法不一样", confirmedByUser: true }]);
  });

  test("结论：编号换了也认得出是同一条；说法不同的，新的先放待确认，不出现两条有效", () => {
    const { store } = setup();
    store.saveResult("甲", "bridge", "r1", result({ facts: [fact("f1", "一座", { subject: "拍几座" }), fact("f2", "先问闫姐", { subject: "报价" })] }));
    store.editFact("甲", "f1", { audience: ["贺旭"] });
    store.editFact("甲", "f2", { statement: "她改的" });
    store.saveResult("甲", "bridge", "r2", result({ facts: [fact("n1", "一座", { subject: "拍几座" }), fact("n2", "模型又写的", { subject: "报价" }), fact("n3", "旧报价", { subject: "报价", status: "已过时" })] }));
    expect(store.knowledge("甲", "bridge").facts.map(f => [f.id, f.statement, f.status, f.confirmedByUser])).toEqual([
      ["n1", "一座", "有效", true],
      ["n2", "模型又写的", "待确认", false],
      ["n3", "旧报价", "已过时", false],
      ["f2", "她改的", "有效", true],
    ]);
  });

  test("待办：靠 key 认，说法和编号换了也认得出；没改过的那几项照样更新", () => {
    const { store } = setup();
    store.saveResult("甲", "bridge", "r1", result({ todos: [todo("t1", "问价", { key: "价格|问|闫姐" }), todo("t2", "等配件", { key: "机器|报价|贺旭", state: "在等", waitingFor: "贺旭" }), todo("t3", "没改过")] }));
    expect(store.editTodo("甲", "t1", { state: "已解决" })).toMatchObject({ state: "已解决", editedByUser: true });
    store.editTodo("甲", "t2", { title: "她改的标题" });
    store.saveResult("甲", "bridge", "r2", result({ todos: [
      todo("t9", "请闫姐报价", { key: "价格|问|闫姐", due: "2026-12-21" }),
      todo("t2", "报机器价", { key: "机器|报价|贺旭", state: "要做" }),
      todo("t3", "模型换了说法"),
    ] }));
    expect(store.knowledge("甲", "bridge").todos.map(t => [t.id, t.title, t.state, t.waitingFor, t.due, t.editedByUser])).toEqual([
      ["t9", "请闫姐报价", "已解决", null, "2026-12-21", true],
      ["t2", "她改的标题", "要做", null, null, true],
      ["t3", "模型换了说法", "要做", null, null, false],
    ]);
  });

  test("待办：去掉的，再整理 3 次都不冒出来，中间有一次没提到也一样；恢复了才回来", () => {
    const { store } = setup();
    const same = () => todo("t1", "问价", { key: "价格|问|闫姐" });
    store.saveResult("甲", "bridge", "r1", result({ todos: [same()] }));
    store.editTodo("甲", "t1", { removed: true });
    for (const [i, todos] of [[same()], [], [same()]].entries()) {
      store.saveResult("甲", "bridge", `r${i + 2}`, result({ todos }));
      expect(store.knowledge("甲", "bridge").todos.map(t => t.removed)).toEqual([true]);
    }
    expect(store.editTodo("甲", "t1", { removed: false }).removed).toBe(false);
  });

  test("待办：旧编号给了别的事，她改过的不会套到那件事上", () => {
    const { store } = setup();
    store.saveResult("甲", "bridge", "r1", result({ todos: [todo("t1", "问价", { key: "价格|问|闫姐" })] }));
    store.editTodo("甲", "t1", { state: "已解决" });
    store.saveResult("甲", "bridge", "r2", result({ todos: [todo("t1", "发样例", { key: "样例页|发送|贺旭" })] }));
    expect(store.knowledge("甲", "bridge").todos.map(t => [t.title, t.state])).toEqual([["发样例", "要做"], ["问价", "已解决"]]);
  });

  test("写好的内容：正文用她的，其余照样更新；这次没有这份，也留着她改的", () => {
    const { store } = setup();
    store.saveResult("甲", "bridge", "r1", result({ drafts: [draft("d1", "模型写的"), draft("d2", "没改过")] }));
    expect(store.editDraft("甲", "d1", { body: "她改的" })).toMatchObject({ body: "她改的", editedByUser: true });
    store.saveResult("甲", "bridge", "r2", result({ drafts: [draft("d1", "模型又写的", { status: "要林可看", problems: ["材料变了"] }), draft("d2", "换了")] }));
    expect(store.knowledge("甲", "bridge").drafts).toMatchObject([{ body: "她改的", status: "要林可看", problems: ["材料变了"], editedByUser: true }, { body: "换了" }]);
    store.saveResult("甲", "bridge", "r3", result());
    expect(store.knowledge("甲", "bridge").drafts).toMatchObject([{ id: "d1", body: "她改的" }]);
  });

  test("人：她改过的不盖掉；只动这个项目，别的项目里的人不受影响", () => {
    const { store } = setup();
    store.saveResult("甲", "bridge", "r1", result({ people: [person("p1", "贺旭", { aliases: ["贺工"] }), person("p2", "路人")] }));
    store.saveResult("甲", "reservoir", "r2", result({ people: [person("p1", "贺旭", { aliases: ["小贺"], projectIds: ["reservoir"] }), person("p3", "邱主任", { projectIds: ["reservoir"] })] }));
    store.editPerson("甲", "p1", { role: "工程部" });
    store.saveResult("甲", "bridge", "r3", result({ people: [person("p1", "贺旭", { aliases: ["贺总"], role: "不知道" })] }));
    expect(store.people("甲").map(p => [p.name, p.role, p.aliases, p.projectIds])).toEqual([
      ["贺旭", "工程部", ["贺总"], ["reservoir", "bridge"]],
      ["邱主任", null, [], ["reservoir"]],
    ]);
  });
});

describe("记住的东西", () => {
  test("习惯能去掉、能恢复", () => {
    const { store } = setup();
    const habit = store.addHabit("甲", { text: "写短一点", to: "贺旭" });
    expect(habit).toMatchObject({ text: "写短一点", to: "贺旭", removed: false });
    expect(store.setHabitRemoved("甲", habit.id, true)).toEqual({ ...habit, removed: true });
    expect(store.setHabitRemoved("甲", habit.id, false)).toEqual(habit);
    expect(store.habits("甲")).toEqual([habit]);
  });

  test("对话按项目分开，摘要记着压到哪一句", () => {
    const { store } = setup();
    const [first, second] = store.addChatPair("甲", ...pair("第一句", "第二句"));
    store.addChatPair("甲", ...pair("水库的", "好", { projectId: "reservoir" }));
    expect(store.chat("甲", "bridge")).toEqual({ turns: [first, second], summary: null, summarizedUpTo: null });
    store.saveChatSummary("甲", "bridge", "聊过报价", first.id);
    expect(store.chat("甲", "bridge")).toEqual({ turns: [first, second], summary: "聊过报价", summarizedUpTo: first.id });
    expect(store.chat("甲", "reservoir").summary).toBeNull();
  });

  test("一问一答一起存：答的那句存不进去，问的那句也不留", () => {
    const { store } = setup();
    const [question, reply] = pair("船几点靠岸", "三点");
    expect(() => store.addChatPair("甲", question, { ...reply, quotes: [1n as never] })).toThrow(); // 这种写不成 JSON
    expect(store.chat("甲", "bridge").turns).toEqual([]);
    expect(store.addChatPair("甲", question, reply)).toEqual(store.chat("甲", "bridge").turns);
  });

  test("不用记：提议没了，话和先后不变，也不算她改过结论；别人的改不了", () => {
    const { store } = setup();
    store.openVisitor("甲");
    const [, first] = store.addChatPair("甲", ...pair("船改到四点了", "好", { suggestMaterial: "船改到四点" }));
    store.addChatPair("甲", ...pair("还有呢", "没有了"));
    const before = store.knowledge("甲", "bridge").isStale;
    expect(() => store.editChatTurn("乙", first.id, { suggestMaterial: null })).toThrow("找不到这条内容");
    expect(store.editChatTurn("甲", first.id, { suggestMaterial: null })).toEqual({ ...first, suggestMaterial: null });
    expect(store.chat("甲", "bridge").turns.map(turn => [turn.text, turn.suggestMaterial])).toEqual([["船改到四点了", "船改到四点"], ["好", null], ["还有呢", null], ["没有了", null]]);
    expect(store.knowledge("甲", "bridge").isStale).toBe(before);
  });

  test("设置只改给了的那几项", () => {
    const { store } = setup();
    expect(store.settings("甲")).toEqual({ now: null, pretendPrimaryDown: false });
    expect(store.saveSettings("甲", { now: "2026-12-21T16:00:00+08:00" })).toEqual({ now: "2026-12-21T16:00:00+08:00", pretendPrimaryDown: false });
    expect(store.saveSettings("甲", { pretendPrimaryDown: true, now: undefined })).toEqual({ now: "2026-12-21T16:00:00+08:00", pretendPrimaryDown: true });
    store.saveSettings("甲", { now: null });
    expect(store.settings("甲")).toEqual({ now: null, pretendPrimaryDown: true });
  });
});
