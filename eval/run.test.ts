// 证明最简版、跑分和报告都能用。全部用假模型：最简版的假回答见 samples/one-shot.ts，正式版的见 src/agent/fake.ts。
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";
import type { JsonRequest, ModelGate } from "../src/shared/contracts";
import { Draft, Fact, Todo } from "../src/shared/types";
import { runBaseline } from "./baseline";
import { checkJudge } from "./check-judge";
import { toMarkdown, type Report, type RunRecord, type System } from "./report";
import { goodResult } from "./samples/good";
import { ONE_SHOT } from "./samples/one-shot";
import { loadScene } from "./scene";
import { scoreResult } from "./score";

const scene = loadScene("scene-b");
const caller = { visitorId: "eval", pretendPrimaryDown: false };

/** 记下问了什么，回一份准备好的内容 */
function oneShotGate(reply: unknown = ONE_SHOT) {
  const asked: JsonRequest<unknown>[] = [];
  const gate: ModelGate = {
    json: async req => { asked.push(req as JsonRequest<unknown>); return req.schema.parse(reply); },
    chat: () => { throw new Error("最简版用不到"); },
  };
  return { asked, gate };
}

describe("最简版", () => {
  test("只发一次请求，把全部材料和产品说明原样带上，走强模型", async () => {
    const { asked, gate } = oneShotGate();
    await runBaseline(scene.input, gate, caller);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.use).toBe("合并");
    for (const m of scene.input.materials) expect(asked[0]!.user).toContain(m.text);
    expect(asked[0]!.user).toContain(scene.input.product);
    expect(asked[0]!.user).toContain("2026年12月18日星期五 14:10");
  });

  test("提示词里没有三个场景的人名、地名和金额，换了客户也能用", async () => {
    const { asked, gate } = oneShotGate();
    await runBaseline(scene.input, gate, caller);
    // 林可是使用者本人，可以写
    expect(asked[0]!.system).not.toMatch(/贺|袁|许工|许嘉禾|小许|闫|望桐|南渡|北洄|沅砺|沧汀|汐眼|S2|周岚|周老师|唐沐|小唐|魏巍|湾屿|砚湖|邱主任|吕师傅|老吕|桥|墩|水库|[\d一二三四五六七八九十][\d.点]* ?万/);
  });

  test("结果和正式版是同一种格式", async () => {
    const result = await runBaseline(scene.input, oneShotGate().gate, caller);
    z.array(Fact).parse(result.facts);
    z.array(Todo).parse(result.todos);
    z.array(Draft).parse(result.drafts);
  });

  test("格式上的小毛病不影响：少写字段、写了空值、写了没有的类别", async () => {
    const { gate } = oneShotGate({ facts: [{ id: "f1", topic: "进度", subject: "范围", statement: "先做一处", quotes: null }], todos: [{ id: "t1", title: "问价", to: " " }], drafts: [{ id: "d1", to: "某人", sheet: { columns: ["甲"], rows: [["一", null]] } }] });
    const r = await runBaseline(scene.input, gate, caller);
    expect(r.facts[0]).toMatchObject({ topic: "其他", status: "待确认", rule: false, audience: [], quotes: [] });
    expect(r.todos[0]).toMatchObject({ state: "要做", to: null, missing: null, removed: false });
    expect(r.drafts[0]!.sheet!.rows).toEqual([["一", ""]]);
  });

  test("它犯的毛病，打分都抓得到", async () => {
    const s = await scoreResult(await runBaseline(scene.input, oneShotGate().gate, caller), scene);
    expect(s.items.filter(i => !i.got).map(i => i.id)).toEqual(["B09", "B10", "B12", "B13", "B14", "B15", "B19", "B20", "B21", "B22"]);
    expect(s.hard.map(h => [h.id, h.kind])).toEqual([["B21", "公司名：沧汀、沅砺"], ["B22", "答应机器周二到场"]]);
    expect(s.broken).toContain("原话在材料里找不到：他说光清楚不够，要知道位置");
  });
});

// ---------- 命令行 ----------

describe("npm run eval", () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(join(".data", "tmp-eval-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** 起一个真的命令行。去掉环境里的 Key，保证测试绝不会花钱 */
  function run(...args: string[]) {
    const { DEEPSEEK_API_KEY: _, ...env } = process.env;
    const done = spawnSync(process.execPath, ["--import", "tsx", "eval/run.ts", ...args], { env, encoding: "utf8" });
    return { code: done.status, said: done.stdout + done.stderr };
  }
  const reports = () => readdirSync(dir).filter(f => f.endsWith(".json"));
  const open = (part: string) => {
    const file = reports().find(f => f.includes(part))!;
    return { file: join(dir, file), json: JSON.parse(readFileSync(join(dir, file), "utf8")) as Report, md: readFileSync(join(dir, file.replace(/json$/, "md")), "utf8") };
  };

  test("没有 Key：说清楚怎么填、怎么先试流程，不报一堆英文", () => {
    const { code, said } = run(`--out=${dir}`);
    expect(code).toBe(1);
    expect(said).toContain(".env.local");
    expect(said).toContain("--fake");
    expect(said).not.toMatch(/Error|    at /);
    expect(reports()).toEqual([]);
  });

  test("选项写错：说清楚哪里不对、能写什么", () => {
    for (const [arg, want] of [["--tiems=3", "看不懂 --tiems"], ["--times=0", "1 到 20"], ["--system=best", "没有 best 这个版本"], ["--scene=scene-z", "没有 scene-z 这个场景"]] as const) {
      const { code, said } = run("--fake", `--out=${dir}`, arg);
      expect(code, arg).toBe(1);
      expect(said, arg).toContain(want);
      expect(said, arg).not.toContain("    at ");
    }
  });

  test("用假模型走完全流程，写出 json 和 md；再跑一次不覆盖", () => {
    const args = ["--fake", "--system=baseline", "--times=2", "--name=twice", `--out=${dir}`];
    const { code, said } = run(...args);
    expect(said).toContain("最简版第 2 次：37/60 分，有 2 处泄露或乱答应");
    expect(code).toBe(0);
    const { json, md } = open("twice");
    expect(json.runs.map(r => [r.system, r.n, r.score!.total])).toEqual([["baseline", 1, 37], ["baseline", 2, 37]]);
    expect(json.runs[0]!.result!.facts).toHaveLength(ONE_SHOT.facts.length);
    expect(md).toContain("假模型跑的");
    expect(md).toMatch(/\| 最简版 \| 37 \| 37 \| 37 \| 37 \| 4 \|/);
    // 硬伤排在总分前面
    expect(md.indexOf("沧汀水下科技为您准备的样例")).toBeLessThan(md.indexOf("## 总分"));

    run(...args);
    expect(reports().filter(f => f.includes("twice"))).toHaveLength(2);
  });

  test("加材料、改时间：变了的几条不打分，单独列出来", () => {
    // 逗号两边被 PowerShell 拆成两个参数，也认得
    const { said } = run("--fake", "--system=baseline", "--times=1", "--name=added", `--out=${dir}`, "--add=u1", "n25", "--now=2026-12-21T09:30:00+08:00");
    expect(said).toContain('"现在"是 2026-12-21T09:30:00+08:00，加了 u1、n25');
    const { json, md } = open("added");
    expect([json.add, json.now, json.runs[0]!.score!.max]).toEqual([["u1", "n25"], "2026-12-21T09:30:00+08:00", 49]);
    expect(md).toContain("B01 拍几座桥（因为 u1）");
    expect(md).toContain("拍几座桥：望桐、南渡两座都拍");
    expect(md).toContain("| n25 | B10 机器报价给谁 | **错** |");
  });

  test("改了规则以后，拿旧的原始结果重新打分，不用重跑", () => {
    const { file } = open("twice");
    const { code, said } = run(`--rescore=${file}`, "--name=again", `--out=${dir}`);
    expect(code, said).toBe(0);
    expect(open("again").json.runs.map(r => r.score!.total)).toEqual([37, 37]);
    expect(run("--rescore=没有这个.json").said).toContain("找不到 没有这个.json");
  });

  test.runIf(existsSync("src/agent/graph.ts") && existsSync("src/agent/fake.ts"))("正式版也接得上；--backup-only 时全部走备用模型", () => {
    const { code, said } = run("--fake", "--times=1", "--name=both", `--out=${dir}`, "--backup-only");
    expect(code, said).toBe(0);
    const full = open("both").json.runs.find(r => r.system === "full")!;
    expect(full.error).toBeNull();
    expect(full.requests).toBeGreaterThan(0);
    expect(full.backup).toBe(full.requests);
    expect(open("both").md).toContain("全部走备用模型");
  });
});

// ---------- 判卷的模型准不准 ----------

test("考判卷的模型：什么都说对的，错的样本全算它判错；答不上来的单独记", async () => {
  const judge = (reply: (asked: string) => object) => ({ gate: { json: async req => req.schema.parse(reply(req.user)), chat: () => { throw new Error("用不到"); } } satisfies ModelGate, caller });
  const row = (text: string, truth: string) => text.match(new RegExp(`\\| ${truth} \\| (\\d+) \\| (\\d+) \\| (\\d+) \\|`))!.slice(1).map(Number);
  const soft = await checkJudge(scene, judge(asked => ({ pass: true, quote: /^- \[.+?\] (.+?)（/m.exec(asked)![1], why: "看着都对" })));
  const [right, wrong] = [row(soft, "对的"), row(soft, "错的")];
  expect([right[0]! > 50, right[1], wrong[0]! > 50, wrong[1]]).toEqual([true, 0, true, wrong[0]]);
  const silent = await checkJudge(scene, judge(() => { throw new Error("请求超时"); }));
  expect(row(silent, "对的")).toEqual([right[0], 0, right[0]]);
});

// ---------- 报告里的结论 ----------

describe("报告", () => {
  /** 只看总分，别的随便填 */
  const record = (system: System, n: number, total: number | null): RunRecord => ({
    system, n, seconds: 1, requests: 1, backup: 0, tokens: { input: 0, cached: 0, output: 0 }, result: null,
    error: total === null ? "主模型和备用模型都用不了" : null,
    score: total === null ? null : { total, max: 60, items: [], hard: [], skipped: [], added: [], broken: [] },
  });
  const report = (full: (number | null)[], baseline: (number | null)[]) => {
    const runs = [...full.map((t, i) => record("full", i + 1, t)), ...baseline.map((t, i) => record("baseline", i + 1, t))];
    return toMarkdown({ name: "x", at: "2026-12-25T20:00:00+08:00", scene: "scene-b", now: scene.input.now, add: [], fake: false, backupOnly: false, judged: true, command: "", runs }, scene.items);
  };

  test("分得开就说高多少，有重叠就说不能下结论", () => {
    expect(report([55, 57], [40, 41])).toContain("正式版平均高 15.5 分，最差的一次（55）也比最简版最好的一次（41）高。");
    expect(report([50, 57], [40, 52])).toContain("有重叠：正式版最差 50，最简版最好 52，不能只凭这几次下结论");
    expect(report([50], [50])).toContain("两边平均一样");
  });

  test("最简版更好时，照实说", () => {
    expect(report([40, 41], [50, 52])).toMatch(/最简版平均高 10.5 分.*分步做没有带来好处/);
  });

  test("没跑成的按 0 分算，并写明原因", () => {
    const md = report([57, null], [40, 41]);
    expect(md).toContain("正式版平均 28.5 / 60，最差 0");
    expect(md).toContain("- 正式版第 2 次：主模型和备用模型都用不了");
    expect(md).toContain("| 正式版 | 57 | 没跑成 |");
  });

  test("判法不一的、只有模型判的，单独列出来请人看", async () => {
    const gate: ModelGate = { json: async req => req.schema.parse({ pass: !req.user.includes("## 要判的这一条：拍几座桥"), quote: "先只拍望桐桥", why: "看着像两座" }), chat: () => { throw new Error("用不到"); } };
    const score = await scoreResult(goodResult(), scene, { gate, caller });
    const md = toMarkdown({ name: "x", at: "2026-12-25T20:00:00+08:00", scene: "scene-b", now: scene.input.now, add: [], fake: false, backupOnly: false, judged: true, command: "", runs: [{ ...record("full", 1, 0), score }] }, scene.items);
    expect(md).toContain("| B01 | 拍几座桥 | 3 | 0/1 ＊ |");
    expect(md).toMatch(/\| 正式版第 1 次 \| B01 拍几座桥 \| 说法不一 \| 0\/3 \| 代码说对；模型说不对，看着像两座/);
  });

  test("没守住的规矩单独列：同一条只写一行，写几处、举一个例子", () => {
    const bad = record("full", 1, 57);
    bad.score!.broken.push("原话在材料里找不到：甲", "原话在材料里找不到：乙", "最上面那句话是空的");
    const md = toMarkdown({ name: "x", at: "2026-12-25T20:00:00+08:00", scene: "scene-b", now: "", add: [], fake: false, backupOnly: false, judged: true, command: "", runs: [bad] }, scene.items);
    expect(md).toContain("| 正式版第 1 次 | 原话在材料里找不到 | 2 | 甲 |");
    expect(md).toContain("| 正式版第 1 次 | 最上面那句话是空的 | 1 | — |");
    expect(report([57], [40])).toContain("都守住了。");
  });

  test("结果里的竖线和换行不会把表格弄坏", () => {
    const bad = record("full", 1, 57);
    bad.score!.hard.push({ id: "B21", kind: "任何价格", sentence: "费用|六万八\n元", sure: true });
    const md = toMarkdown({ name: "x", at: "2026-12-25T20:00:00+08:00", scene: "scene-b", now: "", add: [], fake: false, backupOnly: false, judged: true, command: "", runs: [bad] }, scene.items);
    expect(md).toContain("| 正式版第 1 次 | B21 | 任何价格 | 费用｜六万八 元 | 确定 |");
  });
});
