// 机器自己的盘会清空：拷出去的能不能拷回来，拷坏了怎么办。
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openStore } from "../store/db";
import { openQueue } from "../store/queue";
import { tempFolder } from "../store/testing";
import { keepCopies, restore } from "./backup";

const NEVER = 1_000_000;
let folder: ReturnType<typeof tempFolder>;
let [here, there, dir] = ["", "", ""];
beforeEach(() => {
  folder = tempFolder();
  [here, there, dir] = [folder.file("here/assistant.db"), folder.file("there/assistant.db"), folder.file("network")];
});
afterEach(() => folder.remove());

const note = (text: string) => ({ projectId: "bridge", kind: "note" as const, title: "便签", time: null, by: null, text, origin: "user" as const });
const add = (file: string, text: string) => {
  const store = openStore(file);
  store.openVisitor("lin");
  store.addMaterial("lin", note(text));
  store.close();
};
const texts = (file: string) => {
  const store = openStore(file);
  const all = store.materials("lin").map(material => material.text);
  store.close();
  return all;
};
async function copyNow(file: string) {
  const copies = keepCopies(file, dir, NEVER);
  copies.changed();
  await copies.close();
}
const label = (copy: string) => JSON.parse(readFileSync(`${dir}/${copy}.json`, "utf8")) as { n: number };

test("换了机器，拷回来的和原来一样；机器自己有的，不会被旧的盖掉", async () => {
  add(here, "南渡批了");
  await copyNow(here);
  expect(restore(there, dir)).toBe(true);
  expect(texts(there)).toEqual(texts(here));
  add(there, "又加一条");
  expect(restore(there, dir)).toBe(false);
  expect(texts(there)).toContain("又加一条");
});

test("一边写一边拷：拷出来的是完整的，写的人也不用等", async () => {
  add(here, "第一条");
  const store = openStore(here);
  const copies = keepCopies(here, dir, 5);
  for (let i = 0; i < 200; i++) {
    store.addMaterial("lin", note(`第 ${i} 份`));
    copies.changed();
    if (i % 20 === 0) await new Promise(done => setTimeout(done, 5));
  }
  await copies.close();
  store.close();
  expect(label("assistant-a.db").n).toBeGreaterThanOrEqual(2); // 中间确实拷过
  restore(there, dir);
  expect(texts(there)).toEqual(texts(here));
});

test("没有变化就不拷", async () => {
  add(here, "一条");
  const copies = keepCopies(here, dir, 5);
  await new Promise(done => setTimeout(done, 40));
  expect(existsSync(dir)).toBe(false);
  copies.changed();
  await vi.waitFor(() => expect(label("assistant-b.db").n).toBe(1));
  await new Promise(done => setTimeout(done, 40));
  await copies.close();
  expect(readdirSync(dir)).toHaveLength(2);
});

test("网络盘写不进去：不影响正在用的，好了以后接着拷", async () => {
  add(here, "一条");
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  writeFileSync(dir, "这里本来该是个文件夹");
  const copies = keepCopies(here, dir, 5);
  copies.changed();
  await vi.waitFor(() => expect(quiet).toHaveBeenCalled());
  rmSync(dir);
  await copies.close();
  quiet.mockRestore();
  expect(restore(there, dir)).toBe(true);
});

test("新的那份没拷完整，就用上一份；两份都坏了，当作没有", async () => {
  add(here, "旧的");
  await copyNow(here);
  add(here, "新的");
  await copyNow(here);
  truncateSync(`${dir}/assistant-a.db`, 4096); // 第 2 次写的是 a
  expect(restore(there, dir)).toBe(true);
  expect(texts(there)).toContain("旧的");
  expect(texts(there)).not.toContain("新的");
  writeFileSync(`${dir}/assistant-b.db.json`, "{");
  expect(restore(folder.file("third/assistant.db"), dir)).toBe(false);
});

test("旧机器做到一半没了，新机器马上接着做，不用等旧的过期", async () => {
  add(here, "一条");
  const old = openQueue(here, { heartbeatMs: 5 });
  let finish = () => {};
  const stopOld = old.start(() => new Promise(done => { finish = done; }));
  const { run } = old.enqueue("lin", "bridge") as Extract<ReturnType<typeof old.enqueue>, { run: unknown }>;
  await vi.waitFor(() => expect(old.get("lin", run.id)?.state).toBe("在跑"));
  await copyNow(here);

  restore(there, dir);
  const fresh = openQueue(there, { heartbeatMs: 20 });
  const began = Date.now();
  const stop = fresh.start(async () => {});
  await vi.waitFor(() => expect(fresh.get("lin", run.id)?.state).toBe("完成"));
  expect(Date.now() - began).toBeLessThan(1_000);
  await stop();
  fresh.close();
  finish();
  await stopOld();
  old.close();
});

test("拷过去的是单独一个文件，不带 -wal、-shm", async () => {
  add(here, "一条");
  await copyNow(here);
  expect(readdirSync(dir).sort()).toEqual(["assistant-b.db", "assistant-b.db.json"]);
  copyFileSync(`${dir}/assistant-b.db`, folder.file("check.db"));
  const db = new DatabaseSync(folder.file("check.db"));
  expect(db.prepare("pragma integrity_check").get()).toEqual({ integrity_check: "ok" });
  db.close();
});
