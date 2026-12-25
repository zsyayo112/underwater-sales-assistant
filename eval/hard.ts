// 四个加难的测试：
//   npm run hard -- bulk     [--fake] [--cut]        1,000 份材料、10 个项目一起整理。--cut 只配假模型：做到一半停掉、断电，看接不接得上
//   npm run hard -- chat     [--fake]                连着聊 50 句
//   npm run hard -- second   [--fake] [--times=3]    两个项目，同一个人
//   npm run hard -- crowd    --url=http://127.0.0.1:3210 [--people=20]   很多人同时用，只走 HTTP
//   --fake      用假模型走一遍流程，不要 Key，不花钱。crowd 用什么模型由网站定，网站开着假模型时才加它，报告就不会和真的混在一起
//   --each=30   配 --cut 用：每个项目取几份材料，最多 100。三个进程一起跑很占内存，平时少取一点
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { beijing } from "../src/store/time";
import { newFile, noKey, resultsDir, Stop } from "./files";
import { describeBulk, judgeBulk, runBulk } from "./hard/bulk";
import { chatSources, describeChat, judgeChat, readChat, runChat } from "./hard/chat";
import { describeCrowd, judgeCrowd, runCrowd } from "./hard/crowd";
import { describeCut, judgeCut, runCut } from "./hard/cut";
import { billFor, openMeter, type Meter } from "./hard/meter";
import { conclusion, toMarkdown, type HardReport } from "./hard/report";
import { describeSecond, judgeSecond, readSecond, runSecond } from "./hard/second";

const USAGE = `用法：
npm run hard -- bulk     [--fake] [--cut] [--each=30]
npm run hard -- chat     [--fake]
npm run hard -- second   [--fake] [--times=3]
npm run hard -- crowd    --url=http://127.0.0.1:3210 [--people=20] [--fake]`;

function readOptions(argv: string[]) {
  const text = { type: "string" } as const;
  const flag = { type: "boolean", default: false } as const;
  const parse = () => parseArgs({ args: argv, allowPositionals: true, options: { fake: flag, cut: flag, times: text, each: text, url: text, people: text, out: text } });
  let given: ReturnType<typeof parse>;
  try {
    given = parse();
  } catch (e) {
    const which = (e as Error).message.match(/'(-[^' ]+)/)?.[1];
    throw new Stop(`${which ? `看不懂 ${which} 这个选项` : "选项写得不对"}。\n${USAGE}`);
  }
  const count = (name: "times" | "each" | "people", usual: number, most: number) => {
    const n = Number(given.values[name] ?? usual);
    if (!Number.isInteger(n) || n < 1 || n > most) throw new Stop(`--${name} 要写 1 到 ${most} 的整数`);
    return n;
  };
  return { ...given.values, test: given.positionals[0] ?? "", times: count("times", 3, 20), each: count("each", 30, 100), people: count("people", 20, 500), command: ["npm run hard --", ...argv].join(" ") };
}
type Options = ReturnType<typeof readOptions>;

/** 跑完一个测试交回来的东西 */
export interface Outcome extends Pick<HardReport, "title" | "checks" | "body" | "cost"> {
  raw: object;
}

/** keep：做完一大步就存一份原始结果，后面出了错，花过钱的结果也还在 */
type Test = (options: Options, keep: (raw: object) => void) => Promise<Outcome>;

function meterFor({ fake, test }: Options): Meter {
  if (!fake && !process.env.DEEPSEEK_API_KEY) throw new Stop(noKey(`npm run hard -- ${test} --fake`));
  return openMeter(fake);
}

/** 判卷的也算在内 */
function costOf({ requests }: Meter, fake: boolean): string {
  const { requests: times, peak, yuan } = billFor(requests);
  return `一共问模型 ${times} 次，${fake ? "假模型，不花钱" : `约 ${yuan.toFixed(2)} 元，判卷的也算在内。其中 ${peak} 次在高峰时段，按两倍算`}`;
}

const say = (line: string) => console.log(line);

const TESTS: Record<string, Test> = {
  async bulk(options, keep) {
    if (options.cut) {
      if (!options.fake) throw new Stop("--cut 只能配假模型：真模型每次的回答不一样，没法逐字比。后面加上 --fake");
      const raw = await runCut(options.each, say);
      return { title: "做到一半断掉，再接着做", checks: judgeCut(raw), body: describeCut(raw), raw };
    }
    const meter = meterFor(options);
    const raw = await runBulk(meter, keep, say);
    return { title: "1,000 份材料", checks: judgeBulk(raw, options.fake), body: describeBulk(raw, options.fake), cost: costOf(meter, options.fake), raw };
  },
  async chat(options, keep) {
    const meter = meterFor(options);
    const raw = await runChat(meter, options.fake, keep, say);
    const [file, sources] = [readChat(), chatSources()];
    return { title: "连着聊 50 句", checks: judgeChat(raw, file, sources, options.fake), body: describeChat(raw, file, sources, options.fake), cost: costOf(meter, options.fake), raw };
  },
  async second(options, keep) {
    const meter = meterFor(options);
    const runs = await runSecond(meter.gate, options.fake, options.times, keep, say);
    return { title: "两个项目，同一个贺旭", checks: judgeSecond(runs, options.fake), body: describeSecond(runs, readSecond(), options.fake), cost: costOf(meter, options.fake), raw: { runs } };
  },
  async crowd({ url, people }) {
    if (!url || !URL.canParse(url)) throw new Stop("要写对着哪个网站测，例如 --url=http://127.0.0.1:3210");
    const visits = await runCrowd({ url, people }, say);
    return { title: `${people} 个人同时用`, checks: judgeCrowd(visits), body: describeCrowd(visits, url), raw: { url, visits } };
  },
};

async function run(options: Options): Promise<void> {
  const test = TESTS[options.test];
  if (!test) throw new Stop(`${options.test ? `没有 ${options.test} 这个测试` : "要写跑哪个测试"}。\n${USAGE}`);
  const at = beijing();
  const path = newFile(options.out ?? resultsDir(options.fake), ["hard", options.test, options.cut && "cut", options.fake && "fake"].filter(Boolean).join("-"));
  const save = (more: object) => writeFileSync(`${path}.json`, `${JSON.stringify({ at, command: options.command, fake: options.fake, ...more }, null, 1)}\n`);

  const { raw, ...told } = await test(options, raw => save({ raw }));
  save({ title: told.title, checks: told.checks, cost: told.cost, raw });
  const report: HardReport = { ...told, at, command: options.command, fake: options.fake };
  writeFileSync(`${path}.md`, toMarkdown(report));
  say(`\n${conclusion(report).replaceAll("**", "")}\n报告：${path}.md（原始结果在同名的 .json）`);
}

/** 返回 1 是没跑成；跑完了没过，也返回 0，过没过看报告，和 eval/run.ts 一样 */
export async function main(argv: string[]): Promise<number> {
  try {
    await run(readOptions(argv));
    return 0;
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    say(e.message);
    return 1;
  }
}

// 被测试引用时不跑
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
