// 很多人同时用：只走 HTTP，对着一个正在跑的网站。看会不会串到别人那里、连点会不会多跑、出不出错、要等多久。
import { setTimeout as sleep } from "node:timers/promises";
import { type PageState, type StartRunResult, VISITOR_HEADER } from "../../src/shared/api";
import type { RunView } from "../../src/shared/types";
import { table, type Check } from "./report";
import { isWorking } from "./room";

export interface CrowdOptions {
  url: string;
  people: number;
  /** 断网、网站出错，过多久再试 */
  retryMs: number;
  /** 说"太多人"以后，过多久再点 */
  waitMs: number;
  /** 多久看一次进度 */
  lookMs: number;
  /** 一个人最多等多久 */
  longestMs: number;
}
/** 看进度的快慢和页面一样 */
const USUAL = { retryMs: 1_000, waitMs: 10_000, lookMs: 1_000, longestMs: 600_000 };

/** 一个人这一趟的经过，原样存进 json */
export interface Visit {
  n: number;
  /** 写进自己材料里的暗号，谁都不一样 */
  code: string;
  projectId: string;
  /** 打开页面用了几毫秒：网页、脚本和样式、页面上的数据都到齐 */
  openMs: number | null;
  /** 从点整理到做完用了几毫秒，被挡在外面等的时间也算 */
  runMs: number | null;
  /** 一口气点了几下 */
  clicks: number;
  /** 这几下一共排进去几次整理，应该是 1 */
  runs: number;
  /** 被告知"太多人"时的原话，一次一条 */
  refused: string[];
  errors: string[];
  sawOwn: boolean;
  /** 看到了谁的暗号 */
  sawOthers: string[];
}

/** 前几个人连点，每人点几下 */
const CLICKERS = 10;
const CLICKS = 10;
const TRIES = 3;
/** 魔搭会拦没有浏览器标识的请求 */
const BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

// ---------- 一个人的浏览器 ----------

interface Reply {
  status: number;
  text: string;
}

const isFine = (status: number) => status < 400;
const isBusy = (status: number) => status === 429;

/** 头一次来没有编号，网站给一个，以后每次都带上。出的错都记进 errors */
function openBrowser({ url, retryMs }: CrowdOptions, errors: string[]) {
  let visitor = "";

  async function once(method: string, path: string, body?: object): Promise<Reply> {
    const response = await fetch(new URL(path, url), {
      method,
      headers: { "user-agent": BROWSER, ...(visitor && { [VISITOR_HEADER]: visitor }), ...(body && { "content-type": "application/json" }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    visitor = response.headers.get(VISITOR_HEADER) ?? visitor;
    return { status: response.status, text: await response.text() };
  }

  /** 断网、网站出错：记下来，过一会儿再试，最多三次。都不行就返回 null */
  async function send(method: string, path: string, body?: object, accept = isFine): Promise<Reply | null> {
    const what = `${method} ${path.replace(/\?.*/, "").replace(/[0-9a-f-]{36}/, "[id]").replace(/(_next).*/, "$1")}`;
    for (let i = 0; i < TRIES; i++) {
      if (i) await sleep(retryMs);
      try {
        const reply = await once(method, path, body);
        if (accept(reply.status)) return reply;
        errors.push(`${what}：${reply.status} ${messageIn(reply)}`);
      } catch (e) {
        const { name, message, cause } = e as Error & { cause?: { code?: string } };
        errors.push(`${what}：${name === "TimeoutError" ? "一分钟没回应" : `连不上，${cause?.code ?? message}`}`);
      }
    }
    return null;
  }

  return {
    send,
    async json<T>(method: string, path: string, body?: object): Promise<T | null> {
      const reply = await send(method, path, body);
      return reply && (JSON.parse(reply.text) as T);
    },
  };
}

/** 我们的接口出错时有一句人话；半路被别处拦下来的没有，只看开头 */
function messageIn({ text }: Reply): string {
  try {
    return (JSON.parse(text) as { message: string }).message;
  } catch {
    return text.replace(/<[^>]*>|\s+/g, " ").trim().slice(0, 80);
  }
}

// ---------- 一个人从头到尾 ----------

interface Person {
  me: Visit;
  browser: ReturnType<typeof openBrowser>;
  /** 别人的暗号 */
  others: string[];
}

const since = (start: number) => Math.round(performance.now() - start);
/** 用来找暗号。抄写时加了空格、横线、改了大小写，也认得出 */
const allText = (data: unknown) => JSON.stringify(data).toUpperCase().replace(/[\s-]/g, "");

/** 哪一步走不下去就停在哪一步，原因已经记在 me.errors 里 */
async function visit(person: Person, options: CrowdOptions): Promise<void> {
  const { me, browser } = person;
  const opened = performance.now();
  const page = await openPage(person);
  if (!page) return;
  me.openMs = since(opened);

  const text = `手机便签\n贺工说进场要报放行码，这次的放行码是 ${me.code}，门卫只认这个`;
  const note = await browser.json("POST", "/api/materials", { projectId: me.projectId, kind: "note", title: "手机便签", time: page.now, by: "林可", text });
  if (!note) return;

  const clicked = performance.now();
  const runs = await clickUntilIn(person, options);
  me.runs = runs.length;
  const done = await Promise.all(runs.map(run => follow(person, run, clicked, options)));
  if (!done.length || !done.every(Boolean)) return;
  me.runMs = since(clicked);

  const after = await look(person);
  if (after) me.sawOwn = allText([after.headline, after.facts, after.todos, after.drafts]).includes(me.code);
}

/** 网页先到，里面写了还要哪些脚本和样式 */
async function openPage(person: Person): Promise<PageState | null> {
  const page = await person.browser.send("GET", "/");
  if (!page) return null;
  const files = new Set(page.text.match(/\/_next\/static\/[^"'\\?]+\.(?:js|css)/g));
  const [state] = await Promise.all([look(person), ...[...files].map(file => person.browser.send("GET", file))]);
  return state;
}

/** 看一眼页面上的全部数据。别人的暗号出现在哪里都算串，材料和过程记录里也算 */
async function look({ me, browser, others }: Person): Promise<PageState | null> {
  const state = await browser.json<PageState>("GET", `/api/state?project=${me.projectId}`);
  if (!state) return null;
  me.projectId = state.projectId;
  const text = allText(state); // 只转一次：人多时一个个转，脚本自己会卡住，量出来的时间就不准了
  me.sawOthers = [...new Set([...me.sawOthers, ...others.filter(code => text.includes(code))])];
  return state;
}

/** 点"重新整理"。说"太多人"就过一会儿再点，和页面前的人一样。返回排进去的整理，连点也应该只有一个 */
async function clickUntilIn({ me, browser }: Person, { waitMs, longestMs }: CrowdOptions): Promise<RunView[]> {
  const start = performance.now();
  for (let clicks = me.clicks; ; clicks = 1) {
    const click = () => browser.send("POST", "/api/runs", { projectId: me.projectId }, status => isFine(status) || isBusy(status));
    const replies = (await Promise.all(Array.from({ length: clicks }, click))).filter(reply => reply !== null);
    const busy = replies.filter(reply => isBusy(reply.status)).map(messageIn);
    me.refused.push(...busy);

    const accepted = replies.filter(reply => isFine(reply.status)).map(reply => (JSON.parse(reply.text) as StartRunResult).run);
    if (accepted.length) return [...new Map(accepted.map(run => [run.id, run])).values()];
    if (!busy.length) return []; // 不是人多，是出错了，已经记下
    // 次数用完了，等几分钟也没用
    if (/小时|明天/.test(busy[0]!) || since(start) > longestMs) {
      me.errors.push(`一直没排进去：${busy[0]}`);
      return [];
    }
    await sleep(waitMs);
  }
}

/** 隔一会儿看一次进度，直到做完。没做成就记下原因 */
async function follow({ me, browser }: Person, run: RunView, clicked: number, { lookMs, longestMs }: CrowdOptions): Promise<boolean> {
  let now = run;
  while (isWorking(now) && since(clicked) < longestMs) {
    await sleep(lookMs);
    now = (await browser.json<RunView>("GET", `/api/runs/${run.id}`)) ?? now;
  }
  if (now.state !== "完成") me.errors.push(isWorking(now) ? "等了太久，还没做完" : `整理${now.state}：${now.error ?? "没说原因"}`);
  return now.state === "完成";
}

export async function runCrowd(given: Partial<CrowdOptions> & Pick<CrowdOptions, "url" | "people">, say: (line: string) => void): Promise<Visit[]> {
  const options = { ...USUAL, ...given };
  // 每次跑都换一批暗号，免得和上次留在网站里的混在一起。位数一样，谁的都不会是别人的一截
  const batch = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, "X");
  const codes = Array.from({ length: options.people }, (_, i) => `MW${batch}${String(i + 1).padStart(3, "0")}`);
  const people = codes.map((code, i): Person => {
    const me: Visit = { n: i + 1, code, projectId: "", openMs: null, runMs: null, clicks: i < CLICKERS ? CLICKS : 1, runs: 0, refused: [], errors: [], sawOwn: false, sawOthers: [] };
    return { me, browser: openBrowser(options, me.errors), others: codes.filter(other => other !== code) };
  });

  let left = people.length;
  await Promise.all(people.map(async person => {
    await visit(person, options);
    if (--left % 10 === 0) say(`还有 ${left} 个人没做完`);
  }));
  // 大家都做完以后再看一遍：这时所有暗号都在网站里了，会串的话现在最容易看到
  await Promise.all(people.map(look));
  return people.map(({ me }) => me);
}

// ---------- 判 ----------

const who = (visits: Visit[]) => `第 ${visits.map(v => v.n).join("、")} 个人`;

export function judgeCrowd(visits: Visit[]): Check[] {
  const unfinished = visits.filter(v => v.runMs === null);
  const mixed = visits.filter(v => v.sawOthers.length);
  const lost = visits.filter(v => v.runMs !== null && !v.sawOwn);
  const clickers = visits.filter(v => v.clicks > 1 && v.runs > 0);
  const extra = clickers.filter(v => v.runs > 1);
  const errors = visits.flatMap(v => v.errors);
  return [
    { rule: "每个人都做完了", ok: !unfinished.length, saw: unfinished.length ? `没做完：${who(unfinished)}` : `${visits.length} 个人都做完了` },
    { rule: "谁都没看到别人的内容", ok: !mixed.length, saw: mixed.length ? `${who(mixed)}看到了别人的，例如第 ${mixed[0]!.n} 个人看到了 ${mixed[0]!.sawOthers[0]}` : "没有串" },
    { rule: "做完以后，结果里有自己刚加的内容", ok: !lost.length, saw: lost.length ? `没看到：${who(lost)}` : "都看到了" },
    { rule: `连点 ${CLICKS} 次，只跑 1 次`, ok: clickers.length ? !extra.length : null, saw: extra.length ? extra.map(v => `第 ${v.n} 个人跑了 ${v.runs} 次`).join("、") : `${clickers.length} 个人连点，都只跑了 1 次` },
    { rule: "没有出错", ok: !errors.length, saw: errors.length ? `${errors.length} 次，例如：${errors[0]}` : "没有" },
  ];
}

// ---------- 写进报告 ----------

const inSeconds = (ms: number | null, without = "—") => (ms === null ? without : `${(ms / 1000).toFixed(1)} 秒`);

function fastestToSlowest(all: (number | null)[]): string[] {
  const list = all.filter(ms => ms !== null).sort((a, b) => a - b);
  return [list[0], list[Math.floor(list.length / 2)], list.at(-1)].map(ms => inSeconds(ms ?? null));
}

/** 一样的话只写一行，后面写几次。多的在前 */
function counted(lines: string[]): [string, number][] {
  const times = new Map<string, number>();
  for (const line of lines) times.set(line, (times.get(line) ?? 0) + 1);
  return [...times].sort((a, b) => b[1] - a[1]);
}

export function describeCrowd(visits: Visit[], url: string): string[] {
  const refused = visits.flatMap(v => v.refused);
  const errors = visits.flatMap(v => v.errors);
  return [
    `${visits.length} 个人同时打开 ${url}，各加一份写着自己暗号的材料，各点整理；其中 ${visits.filter(v => v.clicks > 1).length} 个人一口气点 ${CLICKS} 次。`,
    "",
    "## 要等多久",
    "",
    ...table(["", "最快", "中间", "最慢"], [
      ["打开页面（网页、脚本、数据都到齐）", ...fastestToSlowest(visits.map(v => v.openMs))],
      ["从点整理到做完", ...fastestToSlowest(visits.map(v => v.runMs))],
    ]),
    "",
    "## 被告知“太多人”",
    "",
    ...(refused.length ? [`${visits.filter(v => v.refused.length).length} 个人被挡过，都是过一会儿再点。`, "", ...table(["说的是", "几次"], counted(refused))] : ["没有。"]),
    "",
    "## 出的错",
    "",
    ...(errors.length ? table(["什么错", "几次"], counted(errors)) : ["没有。"]),
    "",
    "## 每个人",
    "",
    ...table(["第几个", "打开页面", "从点到做完", "点了几次", "跑了几次", "被挡几次", "出错几次"],
      visits.map(v => [v.n, inSeconds(v.openMs, "没打开"), inSeconds(v.runMs, "没做完"), v.clicks, v.runs, v.refused.length, v.errors.length])),
  ];
}
