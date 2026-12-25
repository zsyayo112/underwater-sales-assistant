// 真的另开一个进程来测：被强制结束、新旧两个一起干活、卡住又醒过来。一次只多开一个。
import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test } from "vitest";
import { openStore } from "./db";
import { openQueue, type QueueOptions } from "./queue";
import { fakeWork, material, tempFolder, until } from "./testing";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** 强制结束，等它真的没了 */
async function kill(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGKILL");
  await once(child, "exit");
}

const me = process.pid;

function setup(options: Partial<QueueOptions>, pieceMs: number) {
  const folder = tempFolder();
  const db = folder.file("test.db");
  const log = folder.file("log.txt");
  writeFileSync(log, "");
  const store = openStore(db);
  const queue = openQueue(db, options);
  cleanups.push(folder.remove, store.close, queue.close);
  return {
    store,
    queue,
    /** 另开一个进程，等它开工 */
    async another(): Promise<ChildProcess> {
      const file = fileURLToPath(new URL("testing-worker.ts", import.meta.url));
      const child = fork(file, [db, log, String(pieceMs), JSON.stringify(options)], { execArgv: ["--no-warnings", "--import", "tsx"] });
      cleanups.push(() => kill(child));
      await once(child, "message");
      return child;
    },
    /** 这个进程也开工 */
    start() {
      const finish = queue.start(fakeWork(store, log, pieceMs));
      cleanups.push(finish);
      return finish;
    },
    /** 加几份材料，点一次整理 */
    add(visitor: string, count: number, project = "bridge"): string {
      for (let i = 0; i < count; i++) store.addMaterial(visitor, material(`块${i}`, { projectId: project }));
      const answer = queue.enqueue(visitor, project);
      if ("full" in answer) throw new Error("排满了");
      return answer.run.id;
    },
    /** 记录文件里，哪些块"开始"或"存好"过。不写 pid 就是两个进程加起来 */
    noted(what: "开始" | "存好", pid?: number): string[] {
      const lines = readFileSync(log, "utf8").trim().split("\n").map(line => line.split(" "));
      return lines.filter(([by, did]) => did === what && (pid === undefined || Number(by) === pid)).map(([, , visitor, name]) => `${visitor} ${name}`);
    },
    done: (visitor: string, id: string) => until(`${visitor} 的任务做完`, () => queue.get(visitor, id)!.state === "完成"),
  };
}

test("做到一半被强制结束：还在报到时不抢，不报到了才接手，存好的一块都不重做", async () => {
  const t = setup({ heartbeatMs: 50, staleMs: 1_500, perVisitor: 4 }, 60);
  const id = t.add("甲", 200);
  const child = await t.another();
  t.start();
  await sleep(2_000); // 比 staleMs 还久：它一直在报到，就不能抢
  expect(t.noted("开始", me)).toEqual([]);

  await kill(child);
  const died = Date.now();
  const saved = t.noted("存好");
  expect(saved.length).toBeGreaterThan(20);
  await until("接手", () => t.noted("开始", me).length > 0);
  expect(Date.now() - died).toBeGreaterThan(1_000);
  await t.done("甲", id);

  expect(t.noted("开始", me).filter(piece => saved.includes(piece))).toEqual([]);
  expect(new Set(t.noted("存好")).size).toBe(200);
  expect(t.noted("开始").length - 200).toBeLessThanOrEqual(4); // 重做的只有断电那一刻正在做的几块
  expect(t.store.knowledge("甲", "bridge").headline).toBe(`${me} 做完的`);
});

test("新旧两个进程一起干活，两个项目还有一样的块：一块都不重复，也都做完", async () => {
  // 每个进程一个人只跑一个任务，所以同一个人的两个项目会分到两个进程
  const t = setup({ heartbeatMs: 20, total: 4, perVisitor: 1 }, 5);
  const child = await t.another();
  t.start();
  const jobs = ["甲", "乙", "丙", "丁"].flatMap(visitor => ["桥", "水库"].map(project => ({ visitor, id: t.add(visitor, 50, project) })));
  for (const { visitor, id } of jobs) await t.done(visitor, id);
  expect(t.noted("开始").sort()).toEqual([...new Set(t.noted("开始"))].sort());
  expect(t.noted("开始")).toHaveLength(4 * 50);
  for (const pid of [me, child.pid]) expect(t.noted("开始", pid).length).toBeGreaterThan(20);
});

test("在这个进程点停止、接着跑，正在做的那个进程照办，一块都不重做", async () => {
  const t = setup({ heartbeatMs: 500, perVisitor: 8 }, 20);
  const id = t.add("甲", 200);
  await t.another();
  await until("做了 40 块", () => t.noted("开始").length >= 40);
  expect(t.queue.stop("甲", id).state).toBe("停了");
  const atStop = t.noted("开始").length;
  await sleep(700);
  expect(t.noted("开始").length - atStop).toBeLessThanOrEqual(2); // 点的那一刻可能正好有一两块刚开始
  expect(t.queue.get("甲", id)!.state).toBe("停了");

  t.queue.resume("甲", id);
  await until("又做了 40 块", () => t.noted("开始").length >= atStop + 40);
  t.queue.stop("甲", id);
  t.queue.resume("甲", id); // 停完马上接着跑
  await t.done("甲", id);
  expect(t.noted("开始")).toHaveLength(200);
});

test("旧进程正常关掉：在途的存好，新进程不用等就接上，一块都不重做", async () => {
  const t = setup({ heartbeatMs: 50, staleMs: 60_000, perVisitor: 4 }, 30);
  const id = t.add("甲", 100);
  const child = await t.another();
  t.start();
  await until("做了 40 块", () => t.noted("开始").length >= 40);
  child.send("正常关掉");
  await t.done("甲", id); // 要 60 秒没报到才算没人管，所以能做完，就说明没有干等
  expect(t.noted("开始")).toHaveLength(100);
  expect(t.noted("开始", me).length).toBeGreaterThan(20);
});

test("卡住很久的进程醒过来：发现有人接手了，就不再往下做，也不盖掉别人的结果；以后还能接着干活", async () => {
  const t = setup({ heartbeatMs: 50, staleMs: 1_500, perVisitor: 4 }, 40);
  const id = t.add("甲", 280);
  const child = await t.another();
  await until("做了 30 块", () => t.noted("开始").length >= 30);
  child.send("卡住");
  const finish = t.start();
  await until("接手", () => t.noted("开始", me).length > 0);
  const byChild = t.noted("开始", child.pid);
  await t.done("甲", id); // 还没做完它就醒了
  await sleep(200);
  expect(t.noted("开始", child.pid)).toEqual(byChild);
  expect(t.noted("开始").length - 280).toBeLessThanOrEqual(4);
  expect(t.store.knowledge("甲", "bridge").headline).toBe(`${me} 做完的`);

  await finish();
  await t.done("乙", t.add("乙", 5));
  expect(t.store.knowledge("乙", "bridge").headline).toBe(`${child.pid} 做完的`);
});
