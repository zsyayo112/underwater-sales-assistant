// 提示词和代码里不能出现真实材料里的人名、地名、单位和金额，否则换个客户就不灵了。
// 名单由程序从材料里找出来，不靠手写，以后加了新材料也管得到。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { makeBulk } from "../../data/simulated/make-bulk";
import { amountsIn } from "../shared/money";
import { OWNER } from "./names";
import * as prompts from "./prompts";
import { unique } from "./text";

/** 预先跑好的结果是模型写的，不是材料，不看 */
const readAll = (folder: string): string[] => readdirSync(folder, { withFileTypes: true, recursive: true })
  .filter(f => f.isFile() && /\.(txt|csv|json)$/.test(f.name) && !f.parentPath.includes("prerun")).map(f => readFileSync(join(f.parentPath, f.name), "utf8"));
const sources = [...readAll("data"), ...makeBulk().projects.map(p => p.name)];
const text = sources.join("\n").replaceAll("\\n", "\n");

const find = (pattern: RegExp) => [...text.matchAll(pattern)].map(m => m[1]!);
/** 每个人：聊天和录音里标着谁说的、"我是某某"、姓加职务 */
const people = unique([
  ...find(/^\d{1,2}:\d{2}[\s　]+([^\s，。]{2,12})$/gm),
  ...find(/"(?:by|name)": "([^"]{2,12})"/g),
  ...find(/微信：([一-龥]{2,4})/g),
  ...find(/我是([一-龥]{2,3})[，。\s]/g),
  ...find(/((?![是个了的发们老一几这那])[一-龥](?:工|总|姐|哥|主任|老师|经理|处长|站长|馆长|场长|师傅))(?!程|作|具|是|共|会|人|地|期|单|序)/g),
]).filter(name => name !== OWNER);
/** 每个单位和地方：项目卡上写着的，和项目的名字。全称、认得出是哪家的头两个字都不能有 */
const places = unique([
  ...find(/^(?:客户|项目|代理单位|业主单位)　(.+)$/gm).flatMap(value => value.split(/[｜（）()\s　]+/)),
  ...find(/"name": "([^"]{5,})"/g),
  ...makeBulk().projects.map(p => p.name),
].filter(name => name.length >= 5).flatMap(name => [name, name.slice(0, 2)]).concat("望桐", "南渡", "砚湖", "沧汀", "汐眼"));
const amounts = unique(amountsIn(sources).flatMap(a => a.raw)).filter(raw => /[\d一二三四五六七八九十]/.test(raw));

const everyName = [...people, ...places, ...amounts];
const written = Object.values(prompts).flatMap(p => (typeof p === "object" && p && "system" in p ? [`${p.title}\n${p.system}`] : []));

describe("提示词换个客户也能用", () => {
  test("名单里真的有东西可查", () => {
    expect(people.length).toBeGreaterThan(20);
    expect(places.length).toBeGreaterThan(20);
    expect(amounts.length).toBeGreaterThan(10);
    expect(written).toHaveLength(17);
  });

  test.each(written.map(w => [w.split("\n")[0]!, w]))("%s：没有材料里的人名、地名、单位和金额", (_title, prompt) => {
    expect(everyName.filter(word => prompt.includes(word))).toEqual([]);
  });

  test("程序里也没有写死", () => {
    const files = readdirSync("src/agent", { recursive: true, encoding: "utf8" }).filter(f => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith("testing"));
    const found = files.flatMap(f => {
      // "要林可看"是接口里写定的状态，不算
      const code = readFileSync(join("src/agent", f), "utf8").replaceAll("要林可看", "");
      return [...everyName, OWNER].filter(word => code.includes(word)).map(word => `${f}：${word}`);
    });
    expect(files.length).toBeGreaterThan(20);
    expect(found).toEqual([]);
  });
});
