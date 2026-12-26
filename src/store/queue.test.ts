import { writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, test, vi } from "vitest";
import { StoppedError, type Job } from "../shared/contracts";
import type { RunState } from "../shared/types";
import { openStore } from "./db";
import { nextInLine } from "./pieces";
import { openQueue, type QueueOptions } from "./queue";
import { fact, material, result, tempFolder, todo, until } from "./testing";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** 资料库、队伍，加一个假的整理：每份材料做一块，记下每一块是谁的、做了几次、同时有几块 */
function setup(options: Partial<QueueOptions> = {}) {
  const folder = tempFolder();
  const store = openStore(folder.file("test.db"));
  const queue = openQueue(folder.file("test.db"), { heartbeatMs: 20, ...options });
  cleanups.push(folder.remove, store.close, queue.close);

  const made: string[] = [];
  const doing: string[] = [];
  const most = { all: 0, one: 0 };
  let pieceMs = 4;
  /** 做一块。同时有几块，在这里数 */
  const make = async (visitor: string, name: string) => {
    made.push(`${visitor} ${name}`);
    doing.push(visitor);
    most.all = Math.max(most.all, doing.length);
    most.one = Math.max(most.one, doing.filter(v => v === visitor).length);
    await sleep(pieceMs * (0.5 + Math.random()));
    doing.splice(doing.indexOf(visitor), 1);
    return `${visitor} 的 ${name}`;
  };
  /** 正在跑的任务，按"访客 + 项目"数，用来发现同一个项目同时跑了两个 */
  const lanes = new Map<string, number>();
  const overlaps: string[] = [];
  const got = new Map<string, string[]>();
  const work = async (job: Job) => {
    const lane = `${job.visitorId} ${job.projectId}`;
    if (lanes.get(lane)) overlaps.push(lane);
    lanes.set(lane, (lanes.get(lane) ?? 0) + 1);
    try {
      const blocks = store.materials(job.visitorId, { projectId: job.projectId });
      let done = 0;
      got.set(lane, await Promise.all(blocks.map(async block => {
        const value = await job.hooks.once(`读 ${block.text}`, () => make(job.visitorId, block.text));
        job.hooks.progress({ step: "读", done: ++done, total: blocks.length });
        return value;
      })));
      store.saveResult(job.visitorId, job.projectId, job.runId, result({ headline: `读完 ${blocks.length} 块` }));
    } finally {
      lanes.set(lane, lanes.get(lane)! - 1);
    }
  };
  const addBlocks = (visitor: string, count: number, projectId = "bridge", name = "块") => {
    for (let i = 0; i < count; i++) store.addMaterial(visitor, material(`${name}${i}`, { projectId }));
  };
  const add = (visitor: string, project = "bridge") => {
    const answer = queue.enqueue(visitor, project);
    if ("full" in answer) throw new Error("排满了");
    return answer;
  };
  const state = (visitor: string, id: string) => queue.get(visitor, id)!.state;
  const reach = (visitor: string, id: string, wanted: RunState) => until(`${visitor} 的任务变成${wanted}`, () => state(visitor, id) === wanted);
  const start = (doWork = work) => {
    const finish = queue.start(doWork);
    cleanups.push(finish);
    return finish;
  };
  return { path: folder.file("test.db"), store, queue, made, doing, most, overlaps, got, make, work, addBlocks, add, state, reach, start, slow: (ms: number) => void (pieceMs = ms) };
}

const twice = (names: string[]) => names.filter((name, i) => names.indexOf(name) !== i);

describe("预先跑好的小块", () => {
  test("示例材料不用再做，谁都能用；没预先跑过的照常做", async () => {
    const folder = tempFolder();
    cleanups.push(folder.remove);
    writeFileSync(folder.file("一场.pieces.json"), JSON.stringify({ "读 块0": { facts: ["预先跑好的"] } }));
    writeFileSync(folder.file("另一场.pieces.json"), JSON.stringify({ "读 块1": { facts: ["也是预先跑好的"] } }));
    const t = setup({ preparedIn: folder.path });
    t.start();
    for (const visitor of ["甲", "乙"]) {
      t.store.openVisitor(visitor);
      t.addBlocks(visitor, 3);
      await t.reach(visitor, t.add(visitor).run.id, "完成");
      expect(t.got.get(`${visitor} bridge`)).toEqual(expect.arrayContaining([{ facts: ["预先跑好的"] }, { facts: ["也是预先跑好的"] }]));
      expect(t.made).toContain(`${visitor} 块2`);
      expect(t.made).not.toContain(`${visitor} 块0`);
      expect(t.made).not.toContain(`${visitor} 块1`);
    }
  });
});

describe("停止和接着跑", () => {
  test("200 小块做到一半停止：不再开始新的，在途的存好；接着跑只做剩下的", async () => {
    const t = setup();
    t.addBlocks("甲", 200);
    t.start();
    const { run } = t.add("甲");
    await until("做了 90 块", () => t.made.length >= 90);
    expect(t.queue.stop("甲", run.id).state).toBe("停了");
    const atStop = t.made.length;
    await until("在途的都做完", () => t.doing.length === 0);
    await sleep(30);
    expect(t.made.length).toBe(atStop);
    expect(t.queue.get("甲", run.id)).toMatchObject({ state: "停了", step: "读", total: 200, finishedAt: null, error: null });
    expect(t.store.knowledge("甲", "bridge").headline).toBeNull();

    expect(["排队", "在跑"]).toContain(t.queue.resume("甲", run.id).state);
    await t.reach("甲", run.id, "完成");
    expect(t.made).toHaveLength(200);
    expect(twice(t.made)).toEqual([]);
    expect(t.queue.get("甲", run.id)).toMatchObject({ done: 200, total: 200 });
    expect(t.store.knowledge("甲", "bridge").headline).toBe("读完 200 块");
  });

  test("停完马上接着跑，连停三次，正在路上的也不重发", async () => {
    const t = setup();
    t.addBlocks("甲", 200);
    t.start();
    const { run } = t.add("甲");
    for (const count of [40, 90, 150]) {
      await until(`做了 ${count} 块`, () => t.made.length >= count);
      t.queue.stop("甲", run.id);
      t.queue.resume("甲", run.id);
    }
    await t.reach("甲", run.id, "完成");
    expect(t.made).toHaveLength(200);
    expect(twice(t.made)).toEqual([]);
    expect(t.overlaps).toEqual([]);
  });

  test("从别的进程点的停止：手上这一块做完就停，一块新的都不开始", async () => {
    const t = setup({ heartbeatMs: 60_000, perVisitor: 1 }); // 很久才报到一次，所以只能靠每一块开始前自己看
    const other = openQueue(t.path);
    cleanups.push(other.close);
    t.slow(40);
    t.addBlocks("甲", 5);
    const { run } = t.add("甲");
    t.start();
    await until("开始做第一块", () => t.made.length === 1);
    expect(other.stop("甲", run.id).state).toBe("停了");
    await until("这一块做完", () => t.doing.length === 0);
    await sleep(60);
    expect(t.made).toHaveLength(1);
  });

  test("还在排队就停：不会再跑；接着跑排到最后", async () => {
    const t = setup();
    t.addBlocks("甲", 1);
    const { run } = t.add("甲");
    expect(t.queue.stop("甲", run.id).state).toBe("停了");
    t.start();
    await sleep(40);
    expect(t.made).toEqual([]);
    t.queue.resume("甲", run.id);
    await t.reach("甲", run.id, "完成");
    expect(t.made).toHaveLength(1);
  });

  test("同一个项目一个在跑、一个在排队：点一次停止，两个都停；别的项目不受影响", async () => {
    const t = setup();
    t.store.openVisitor("甲");
    t.store.addProject("甲", { id: "wharf", name: "码头", code: null });
    t.addBlocks("甲", 100);
    t.addBlocks("甲", 1, "wharf", "桩");
    t.start();
    const first = t.add("甲").run;
    await until("做了几块", () => t.made.length > 5);
    t.addBlocks("甲", 1, "bridge", "新加的");
    const second = t.add("甲").run;
    const elsewhere = t.add("甲", "wharf").run;
    expect(t.state("甲", second.id)).toBe("排队");

    expect(t.queue.stop("甲", second.id).state).toBe("停了");
    expect(t.state("甲", first.id)).toBe("停了");
    await t.reach("甲", elsewhere.id, "完成");
    expect(t.made.length).toBeLessThan(100);

    t.queue.resume("甲", second.id);
    await t.reach("甲", second.id, "完成");
    expect(t.got.get("甲 bridge")).toHaveLength(t.store.materials("甲", { projectId: "bridge" }).length);
    expect(twice(t.made)).toEqual([]);
    expect(t.state("甲", first.id)).toBe("停了");
  });

  test("点停止的时候其实已经做完了，就算完成；做完的再停、再接着跑都没有影响", async () => {
    const t = setup();
    let letGo = () => {};
    t.start(async () => new Promise<void>(ok => (letGo = ok)));
    const { run } = t.add("甲");
    await t.reach("甲", run.id, "在跑");
    await sleep(5);
    expect(t.queue.stop("甲", run.id).state).toBe("停了");
    letGo();
    await t.reach("甲", run.id, "完成");
    expect(t.queue.stop("甲", run.id).state).toBe("完成");
    expect(t.queue.resume("甲", run.id).state).toBe("完成");
  });

  test("去掉再恢复，做的次数是 0", async () => {
    const t = setup();
    t.addBlocks("甲", 6);
    t.start();
    await t.reach("甲", t.add("甲").run.id, "完成");
    expect(t.made).toHaveLength(6);
    const [first] = t.store.materials("甲");
    for (const removed of [true, false]) {
      t.store.setMaterialRemoved("甲", first!.id, removed);
      const { run, reused } = t.add("甲");
      expect(reused).toBe(false);
      await t.reach("甲", run.id, "完成");
      expect(t.store.knowledge("甲", "bridge").headline).toBe(`读完 ${removed ? 5 : 6} 块`);
    }
    expect(t.made).toHaveLength(6);
  });

  test("程序正常关掉：在途的存好，任务放回队伍；再开起来接着做，不重做", async () => {
    const t = setup();
    t.addBlocks("甲", 100);
    const finish = t.start();
    const { run } = t.add("甲");
    await until("做了 40 块", () => t.made.length >= 40);
    await finish();
    expect(t.doing).toEqual([]);
    expect(t.state("甲", run.id)).toBe("排队");
    const atClose = t.made.length;
    await sleep(40);
    expect(t.made).toHaveLength(atClose);
    t.start();
    await t.reach("甲", run.id, "完成");
    expect(t.made).toHaveLength(100);
    expect(twice(t.made)).toEqual([]);
  });
});

describe("重复点、加材料", () => {
  test("连点 10 次只有 1 个任务，在排队和在跑时都一样；做完再点才是新的", async () => {
    const t = setup();
    t.addBlocks("甲", 5);
    const queued = Array.from({ length: 5 }, () => t.add("甲"));
    t.start();
    const all = [...queued, ...Array.from({ length: 5 }, () => t.add("甲"))];
    expect(new Set(all.map(a => a.run.id)).size).toBe(1);
    expect(all.map(a => a.reused)).toEqual([false, ...Array(9).fill(true)]);
    await t.reach("甲", all[0]!.run.id, "完成");
    expect(t.made).toHaveLength(5);
    const again = t.add("甲");
    expect(again.reused).toBe(false);
    await t.reach("甲", again.run.id, "完成");
    expect(t.made).toHaveLength(5);
  });

  test("正在跑的时候加 1 份材料：后一个任务排在后面，只多做这 1 份", async () => {
    const t = setup();
    t.addBlocks("甲", 30);
    t.start();
    const first = t.add("甲").run;
    await until("开始做了", () => t.made.length > 0);
    t.addBlocks("甲", 1, "bridge", "新加的");
    const second = t.add("甲");
    expect(second).toMatchObject({ reused: false, run: { state: "排队", ahead: 1 } });
    expect(t.add("甲")).toMatchObject({ reused: true, run: { id: second.run.id } });
    expect(t.queue.latest("甲", "bridge")!.id).toBe(second.run.id);
    await t.reach("甲", second.run.id, "完成");
    expect(t.state("甲", first.id)).toBe("完成");
    expect(t.made).toHaveLength(31);
    expect(twice(t.made)).toEqual([]);
    expect(t.overlaps).toEqual([]);
    expect(t.store.knowledge("甲", "bridge").headline).toBe("读完 31 块");
  });

  test("改了设置、记了新习惯、改了结论，都不算连点；排队期间加的材料会一起读", async () => {
    const t = setup();
    t.addBlocks("甲", 1);
    t.store.saveResult("甲", "bridge", "r", result({ todos: [todo("t1", "事")] }));
    const ids = [t.add("甲").run.id];
    for (const change of [
      () => t.store.saveSettings("甲", { now: "2026-12-21T16:00:00+08:00" }),
      () => t.store.addHabit("甲", { text: "写短一点", to: null }),
      () => t.store.editTodo("甲", "t1", { state: "已解决" }),
      () => t.addBlocks("甲", 1, "bridge", "新加的"),
    ]) {
      change();
      ids.push(t.add("甲").run.id);
    }
    expect(new Set(ids).size).toBe(5);
    t.start();
    await until("第一个在跑", () => t.state("甲", ids[0]!) !== "排队");
    await t.reach("甲", ids.at(-1)!, "完成");
    expect(t.made).toHaveLength(2);
  });

  test("排队满 200 个就先不收，已经在排队的再点还是那一个；有人走了又能收", () => {
    const t = setup();
    const first = t.add("人0").run;
    for (let i = 1; i < 200; i++) t.add(`人${i}`);
    expect(t.queue.enqueue("第201个", "bridge")).toEqual({ full: true, waiting: 200 });
    expect(t.add("人0")).toMatchObject({ reused: true, run: { id: first.id, ahead: 0 } });
    expect(t.add("人7").run.ahead).toBe(7);
    t.queue.stop("人3", t.queue.latest("人3", "bridge")!.id);
    expect(t.add("第201个").run.ahead).toBe(199);
  });
});

describe("很多人同时来", () => {
  test("100 个访客，其中 1 个有 100 块：别人不用等他做完，数据不串，同时在做的不超过上限", async () => {
    const t = setup({ total: 20, perVisitor: 5 });
    t.addBlocks("大户", 100);
    for (let i = 1; i < 100; i++) t.addBlocks(`人${i}`, 2, "bridge", `第${i}人的`);
    t.start();
    const big = t.add("大户").run;
    const others = Array.from({ length: 99 }, (_, i) => ({ visitor: `人${i + 1}`, id: t.add(`人${i + 1}`).run.id }));
    await until("其余 99 人都做完", () => others.every(({ visitor, id }) => t.state(visitor, id) === "完成"));
    expect(t.state("大户", big.id)).toBe("在跑");
    expect(t.made.filter(name => name.startsWith("大户")).length).toBeLessThan(100);
    await t.reach("大户", big.id, "完成");

    expect(t.made).toHaveLength(100 + 99 * 2);
    expect(twice(t.made)).toEqual([]);
    expect(t.most.all).toBeLessThanOrEqual(20);
    expect(t.most.all).toBeGreaterThan(15); // 名额确实用上了
    expect(t.most.one).toBeLessThanOrEqual(5);
    for (const [lane, values] of t.got) for (const value of values) expect(value.startsWith(`${lane.split(" ")[0]} 的 `), `${lane} 拿到了 ${value}`).toBe(true);
    for (const { visitor, id } of others) {
      expect(t.queue.get(visitor, big.id)).toBeNull();
      expect(t.queue.get("大户", id)).toBeNull();
    }
  });

  test("一个人开了很多项目，也只占他自己那几个名额", async () => {
    const t = setup({ total: 6, perVisitor: 2 });
    for (let p = 0; p < 8; p++) t.addBlocks("大户", 3, `项目${p}`, `项目${p}的`);
    t.addBlocks("后来的", 1);
    t.start();
    const ids = Array.from({ length: 8 }, (_, p) => t.add("大户", `项目${p}`).run.id);
    expect(ids.filter(id => t.state("大户", id) === "在跑")).toHaveLength(2);
    await t.reach("后来的", t.add("后来的").run.id, "完成");
    expect(ids.some(id => t.state("大户", id) !== "完成")).toBe(true);
    await until("都做完", () => ids.every(id => t.state("大户", id) === "完成"));
    expect(t.most.one).toBeLessThanOrEqual(2);
  });

  test("下一个轮到谁：手上在做的少的先来，一样多就先来的先，到了上限谁也不给", () => {
    const people = (...names: string[]) => names.map(visitor => ({ visitor }));
    const limits = { total: 4, perVisitor: 2 };
    expect(nextInLine(people("甲", "乙", "丙"), people("甲", "乙"), limits)?.visitor).toBe("丙");
    expect(nextInLine(people("乙", "甲"), people("甲", "乙"), limits)?.visitor).toBe("乙");
    expect(nextInLine(people("甲"), people("甲", "甲"), limits)).toBeUndefined();
    expect(nextInLine(people("丙"), people("甲", "甲", "乙", "乙"), limits)).toBeUndefined();
    expect(nextInLine([], [], limits)).toBeUndefined();
  });

  test("谁也看不到、停不了、接不了别人的任务", async () => {
    const t = setup();
    const { run } = t.add("甲");
    expect(t.queue.get("乙", run.id)).toBeNull();
    expect(t.queue.latest("乙", "bridge")).toBeNull();
    expect(() => t.queue.stop("乙", run.id)).toThrow("找不到这条内容");
    expect(() => t.queue.resume("乙", run.id)).toThrow("找不到这条内容");
    expect(t.state("甲", run.id)).toBe("排队");
  });
});

describe("每一小块只做一次", () => {
  test("同一个人的两个项目同时要同一块，只做一次；停掉其中一个，另一个不受影响", async () => {
    const t = setup();
    t.slow(30);
    const keys = Array.from({ length: 10 }, (_, i) => `共用${i}`);
    t.start(async job => void (await Promise.all(keys.map(key => job.hooks.once(key, () => t.make(job.visitorId, key))))));
    const a = t.add("甲", "桥").run;
    const b = t.add("甲", "水库").run;
    await until("开始做了", () => t.made.length === 10);
    t.queue.stop("甲", a.id);
    await t.reach("甲", b.id, "完成");
    expect(t.state("甲", a.id)).toBe("停了");
    expect(t.made).toHaveLength(10);
  });

  test("停掉的那个还没轮到的块，另一个项目自己接着做", async () => {
    const t = setup({ perVisitor: 2 });
    t.slow(15);
    const keys = Array.from({ length: 12 }, (_, i) => `共用${i}`);
    t.start(async job => void (await Promise.all(keys.map(key => job.hooks.once(key, () => t.make(job.visitorId, key))))));
    const a = t.add("甲", "桥").run;
    const b = t.add("甲", "水库").run;
    await until("开始做了", () => t.made.length >= 2);
    t.queue.stop("甲", a.id);
    await t.reach("甲", b.id, "完成");
    expect(t.made).toHaveLength(12);
    expect(twice(t.made)).toEqual([]);
  });

  test("做这一块时自己抛了停止，另一个在等它的项目会重新做，不会跟着停", async () => {
    const t = setup();
    let calls = 0;
    t.start(job => job.hooks.once("起草", async () => {
      calls++;
      await until("被停掉或者是第二次", () => job.hooks.signal.aborted || calls > 1);
      if (job.hooks.signal.aborted) throw new StoppedError("停了");
      return "稿子";
    }).then(() => {}));
    const a = t.add("甲", "桥").run;
    await until("开始做了", () => calls === 1);
    const b = t.add("甲", "水库").run;
    await t.reach("甲", b.id, "在跑");
    t.queue.stop("甲", a.id);
    await t.reach("甲", b.id, "完成");
    expect(calls).toBe(2);
    expect(t.state("甲", a.id)).toBe("停了");
  });

  test("没做成的不存，下次重做；做成的不重做；第一次和下次拿到的一样", async () => {
    const t = setup();
    let broken = true;
    const seen: unknown[] = [];
    t.start(async job => {
      seen.push(await job.hooks.once("好的", async () => { t.made.push("好的"); return { 空: undefined, 数: 1 }; }));
      seen.push(await job.hooks.once("没有返回值", async () => { t.made.push("没有返回值"); }));
      await job.hooks.once("会坏的", async () => {
        t.made.push("会坏的");
        if (broken) throw new Error("模型没回答");
      });
    });
    const { run } = t.add("甲");
    await t.reach("甲", run.id, "出错");
    expect(t.queue.get("甲", run.id)).toMatchObject({ error: "模型没回答", finishedAt: expect.stringMatching(/\+08:00$/) });
    broken = false;
    expect(t.queue.resume("甲", run.id).error).toBeNull();
    await t.reach("甲", run.id, "完成");
    expect(t.made).toEqual(["好的", "没有返回值", "会坏的", "会坏的"]);
    expect(seen).toEqual([{ 数: 1 }, null, { 数: 1 }, null]);
  });

  test("一块坏了整个任务出错：没开始的不再开始，在途的存好才让下一个任务跑", async () => {
    const t = setup({ total: 4, perVisitor: 4 });
    t.slow(20);
    let broken = true;
    t.start(async job => void (await Promise.all(Array.from({ length: 12 }, (_, i) => job.hooks.once(`块${i}`, async () => {
      if (i === 0 && broken) throw new Error("坏了");
      return t.make("甲", `块${i}`);
    })))));
    const { run } = t.add("甲");
    await t.reach("甲", run.id, "出错");
    expect(t.doing).toEqual([]);
    const atError = t.made.length;
    expect(atError).toBeLessThan(11);
    broken = false;
    t.queue.resume("甲", run.id);
    await t.reach("甲", run.id, "完成");
    expect(t.made).toHaveLength(12);
    expect(twice(t.made)).toEqual([]);
    expect(t.most.all).toBeLessThanOrEqual(4);
  });
});

describe("出岔子的时候", () => {
  test("新旧两个容器同时在，进程号都是 1：也分得清是谁在做，不会互相抢", async () => {
    const t = setup();
    t.addBlocks("甲", 80);
    const old = openQueue(t.path, { heartbeatMs: 20 }); // 同一个进程里再开一个，进程号就一样
    cleanups.push(old.close, old.start(t.work));
    const first = t.add("甲").run;
    await until("旧的做了 20 块", () => t.made.length >= 20);
    t.start();
    t.addBlocks("甲", 1, "bridge", "新加的");
    const second = t.add("甲").run; // 同一个项目的后一个任务，哪个进程都不能提前开始
    await t.reach("甲", second.id, "完成");
    expect(t.state("甲", first.id)).toBe("完成");
    expect(t.overlaps).toEqual([]);
    expect(t.made).toHaveLength(81);
    expect(twice(t.made)).toEqual([]);
  });

  test("电脑睡着又醒过来，两个进程都很久没报到：先醒的不会去抢另一个的", async () => {
    const t = setup({ staleMs: 100, perVisitor: 2 });
    const other = openQueue(t.path, { heartbeatMs: 20, staleMs: 100, perVisitor: 2 });
    t.slow(10);
    t.start();
    cleanups.push(other.close, other.start(t.work));
    // 点在哪个进程，就由哪个进程先拿到，所以一人手上一个任务
    for (const [visitor, queue] of [["甲", t.queue], ["乙", other]] as const) {
      t.addBlocks(visitor, 60);
      queue.enqueue(visitor, "bridge");
    }
    await until("都开始做了", () => t.made.length >= 10);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200); // 两个都一动不动
    for (const visitor of ["甲", "乙"]) await t.reach(visitor, t.queue.latest(visitor, "bridge")!.id, "完成");
    expect(t.overlaps).toEqual([]);
    expect(t.made).toHaveLength(120);
  });

  test("做完了但状态没存进去（例如磁盘满了）：过一会儿自己重来，不会一直卡在“在跑”", async () => {
    const t = setup();
    t.addBlocks("甲", 5);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const disk = new DatabaseSync(t.path);
    disk.exec("create trigger full before update on job when new.state = '完成' begin select raise(fail, '磁盘满了'); end");
    t.start();
    const { run } = t.add("甲");
    await until("没存进去", () => log.mock.calls.length > 0);
    expect(t.state("甲", run.id)).not.toBe("完成");
    disk.exec("drop trigger full");
    disk.close();
    await t.reach("甲", run.id, "完成");
    expect(t.made).toHaveLength(5); // 小块都存着，重来不用重做
    log.mockRestore();
  });
});

describe("给页面看的", () => {
  test("进度、日志、没读成的材料都看得到，时间是北京时间", async () => {
    const t = setup();
    const entry = { at: "2026-12-18T14:10:00+08:00", step: "读" as const, text: "读了 1 段", model: "fake", tries: 2, usedFallback: true, ms: 12, tokens: null };
    t.start(async job => {
      job.hooks.progress({ step: "读", done: 1, total: 3 });
      for (let i = 0; i < 250; i++) job.hooks.log({ ...entry, text: `第 ${i} 条` });
      t.store.saveResult("甲", "bridge", job.runId, result({ failed: [{ materialId: "m1", reason: "读了 4 次都没成" }] }));
    });
    const { run } = t.add("甲");
    await t.reach("甲", run.id, "完成");
    const view = t.queue.get("甲", run.id)!;
    expect(view).toMatchObject({ projectId: "bridge", step: "读", done: 1, total: 3, ahead: 0, error: null, failed: [{ materialId: "m1", reason: "读了 4 次都没成" }] });
    expect(view.log).toHaveLength(200); // 太多就只给最近的
    expect(view.log.at(-1)).toEqual({ ...entry, text: "第 249 条" });
    expect(Math.abs(Date.parse(view.startedAt!) - Date.now())).toBeLessThan(5_000);
    expect(view.startedAt).toMatch(/\+08:00$/);
  });

  test("整理期间她又改过的结论，以她最后改的为准", async () => {
    const t = setup();
    const old = fact("f1", "一座", { status: "待确认", reason: "拿不准", confirmedByUser: true });
    t.store.saveResult("甲", "bridge", "r0", result({ facts: [old] }));
    let letGo = () => {};
    t.start(async job => {
      await new Promise<void>(ok => (letGo = ok));
      t.store.saveResult("甲", "bridge", job.runId, result({ facts: [old] }));
    });
    const { run } = t.add("甲");
    await t.reach("甲", run.id, "在跑");
    await sleep(5);
    t.store.editFact("甲", "f1", { status: "有效" });
    letGo();
    await t.reach("甲", run.id, "完成");
    expect(t.store.knowledge("甲", "bridge").facts).toMatchObject([{ status: "有效", confirmedByUser: true }]);
  });

  test("结果旧没旧，和这次整理开始时比：期间加了材料、改了结论，存完还是旧的", async () => {
    const t = setup();
    const facts = [fact("f1", "一座")];
    t.store.saveResult("甲", "bridge", "r0", result({ facts }));
    let letGo = () => {};
    t.start(async job => {
      await new Promise<void>(ok => (letGo = ok));
      t.store.saveResult("甲", "bridge", job.runId, result({ facts }));
    });
    const staleAfter = async (meanwhile: () => void) => {
      const { run } = t.add("甲");
      await t.reach("甲", run.id, "在跑");
      await sleep(5);
      meanwhile();
      letGo();
      await t.reach("甲", run.id, "完成");
      return t.store.knowledge("甲", "bridge").isStale;
    };
    expect(await staleAfter(() => t.addBlocks("甲", 1))).toBe(true);
    expect(await staleAfter(() => t.store.saveSettings("甲", { pretendPrimaryDown: true }))).toBe(false);
    expect(await staleAfter(() => t.store.editFact("甲", "f1", { audience: ["贺旭"] }))).toBe(true);
    expect(await staleAfter(() => {})).toBe(false);
  });

  test("停了以后加材料再接着跑：新材料一起读了，存完就不旧", async () => {
    const t = setup();
    t.addBlocks("甲", 1);
    const { run } = t.add("甲");
    t.queue.stop("甲", run.id);
    t.addBlocks("甲", 1, "bridge", "新加的");
    t.queue.resume("甲", run.id);
    t.start();
    await t.reach("甲", run.id, "完成");
    expect(t.store.knowledge("甲", "bridge")).toMatchObject({ headline: "读完 2 块", isStale: false });
  });

  test("整理到一半删掉自己建的项目：那次不算数，示例的照常做完；整理到一半恢复示例，自己建的照常做完", async () => {
    const t = setup();
    t.store.openVisitor("甲");
    t.slow(40);
    const build = (id: string) => {
      t.store.addProject("甲", { id, name: id, code: null });
      t.addBlocks("甲", 30, id, `${id}的块`);
      return t.add("甲", id).run.id;
    };
    t.start();
    const [sample, wharf] = [t.add("甲").run.id, build("wharf")];
    await t.reach("甲", wharf, "在跑");
    expect(t.store.removeProject("甲", "wharf")).toBe(true);
    expect([t.queue.get("甲", wharf), t.queue.latest("甲", "wharf")]).toEqual([null, null]);
    await t.reach("甲", sample, "完成");
    await sleep(60);
    expect(t.store.knowledge("甲", "wharf").lastRunAt).toBeNull();

    const tower = build("tower");
    await t.reach("甲", tower, "在跑");
    t.store.resetVisitor("甲");
    expect(t.queue.get("甲", sample)).toBeNull();
    await t.reach("甲", tower, "完成");
    expect(t.store.knowledge("甲", "tower").headline).toBe("读完 30 块");
  });

  test("整理到一半清空数据：那次不算数，结果不会存进来", async () => {
    const t = setup();
    t.store.openVisitor("甲");
    let letGo = () => {};
    let saved = false;
    t.start(async job => {
      await new Promise<void>(ok => (letGo = ok));
      t.store.saveResult("甲", "bridge", job.runId, result({ headline: "清空以前的" }));
      saved = true;
    });
    const { run } = t.add("甲");
    await t.reach("甲", run.id, "在跑");
    await sleep(5);
    t.store.resetVisitor("甲");
    expect(t.queue.get("甲", run.id)).toBeNull();
    expect(t.queue.latest("甲", "bridge")).toBeNull();
    letGo();
    await until("旧的那次跑完了", () => saved);
    expect(t.store.knowledge("甲", "bridge").headline).not.toBe("清空以前的");
  });
});
