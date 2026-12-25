// 从命令行进：写错了说人话；跑完两份报告都在，最上面就说过没过。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { main } from "./hard";
import { tempFolder } from "./hard/room";

const said: string[] = [];
let folder: ReturnType<typeof tempFolder>;
beforeEach(() => {
  folder = tempFolder();
  said.length = 0;
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  vi.spyOn(console, "log").mockImplementation(line => void said.push(String(line)));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  folder.remove();
});

test.each([
  ["没有 Key", ["chat"], "npm run hard -- chat --fake"],
  ["没写跑哪个", [], "要写跑哪个测试"],
  ["没有这个测试", ["bluk"], "没有 bluk 这个测试"],
  ["看不懂的选项", ["bulk", "--fast"], "看不懂 --fast 这个选项"],
  ["断电那个没配假模型", ["bulk", "--cut"], "--cut 只能配假模型"],
  ["没写哪个网站", ["crowd"], "要写对着哪个网站测"],
  ["人数不对", ["crowd", "--url=http://127.0.0.1:1", "--people=0"], "--people 要写 1 到 500 的整数"],
])("%s：说清楚怎么改，不跑，也不留下报告", async (_, args, words) => {
  expect(await main([...args, `--out=${folder.path}`])).toBe(1);
  expect(said.join("\n")).toContain(words);
  expect(readdirSync(folder.path)).toEqual([]);
});

test("跑完：md 给人看，json 留原始结果；最上面写过没过、是不是假模型，最下面写问了几次", async () => {
  expect(await main(["second", "--fake", "--times=1", `--out=${folder.path}`])).toBe(0);
  const [json, md] = readdirSync(folder.path).sort().map(name => readFileSync(join(folder.path, name), "utf8"));
  expect(readdirSync(folder.path).every(name => /^\d{8}-\d{4}-hard-second-fake\.(json|md)$/.test(name))).toBe(true);
  expect(md!.split("\n")[2]).toMatch(/^\*\*过了。\*\* 判了 1 条.*这次配的是假模型/);
  expect(md).toMatch(/一共问模型 \d+ 次，假模型，不花钱/);
  expect(JSON.parse(json!)).toMatchObject({ fake: true, title: "两个项目，同一个贺旭", raw: { runs: [{ n: 1, finished: [{ state: "完成" }, { state: "完成" }] }] } });
});
