// 把一个文件夹放到魔搭创空间：
//   npm run modelscope -- up <空间英文名> <文件夹> [显示的名字]   没有就建，有就更新，然后启动，等到能打开
//   npm run modelscope -- logs <空间英文名> build|run           看构建或运行的日志
// 令牌放在 .env.modelscope，由账号主人自己填。任何输出里都不带令牌。
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const SITE = "https://www.modelscope.cn";
const token = process.env.MODELSCOPE_TOKEN;
if (!token) {
  console.log("还没有魔搭的访问令牌。先在 .env.modelscope 里填 MODELSCOPE_TOKEN。");
  process.exit(1);
}
const hide = (text: string) => text.replaceAll(token, "***");

interface Reply {
  status: number;
  data: any;
  error: string | null;
}

async function call(method: string, path: string, body?: object): Promise<Reply> {
  const response = await fetch(`${SITE}/openapi/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body && { "content-type": "application/json" }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(40_000),
  });
  const reply = await response.json().catch(() => null) as { success?: boolean; data?: unknown; code?: string; message?: string } | null;
  const error = response.ok && reply?.success !== false ? null : hide(`${response.status} ${reply?.code ?? ""} ${reply?.message ?? ""}`);
  return { status: response.status, data: reply?.data ?? reply, error };
}

async function must(method: string, path: string, body?: object) {
  const { data, error } = await call(method, path, body);
  if (error) throw new Error(`${method} ${path}：${error}`);
  return data;
}

/** 令牌从环境变量给 git，不写进网址和 .git/config，也不出现在命令行里 */
function git(args: string[], cwd: string): string {
  const helper = `!f() { echo username=oauth2; echo "password=$MODELSCOPE_TOKEN"; }; f`;
  return hide(execFileSync("git", ["-c", "credential.helper=", "-c", `credential.helper=${helper}`, ...args], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 5 * 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  }));
}

async function up(name: string, folder: string, title = name): Promise<void> {
  const owner = (await must("GET", "/users/me")).username as string;
  const space = `/studios/${owner}/${name}`;
  if ((await call("GET", space)).status === 404) {
    await must("POST", "/studios", {
      owner, repo_name: name, display_name: title, license: "Apache License 2.0", visibility: "protected", // 网页谁都能看，代码不公开
      sdk_type: "docker", hardware: "platform/2v-cpu-8g-mem",
    });
    console.log(`建好了空间 ${owner}/${name}`);
  }

  const copy = mkdtempSync(join(tmpdir(), "modelscope-"));
  try {
    git(["clone", "--quiet", "--depth", "1", `${SITE}/studios/${owner}/${name}.git`, "."], copy);
    // 除了 .git 和它自带的说明，全部换成这次的
    for (const old of readdirSync(copy)) if (![".git", ".gitattributes", "README.md"].includes(old)) rmSync(join(copy, old), { recursive: true });
    cpSync(folder, copy, { recursive: true });
    git(["add", "-A"], copy);
    if (git(["status", "--porcelain"], copy)) {
      git(["-c", "user.name=deploy", "-c", "user.email=deploy@localhost", "commit", "--quiet", "-m", "更新"], copy);
      git(["push", "--quiet"], copy);
      console.log("传上去了");
    } else console.log("内容没变，不用传");
  } finally {
    rmSync(copy, { recursive: true, force: true, maxRetries: 5 });
  }

  await must("POST", `${space}/deploy`);
  console.log("开始启动");
  await waitUntilOpen(space);
}

async function waitUntilOpen(space: string): Promise<void> {
  const began = Date.now();
  let last = "";
  while (Date.now() - began < 20 * 60_000) {
    await sleep(10_000);
    const { data } = await call("GET", space);
    const status = String(data?.runtime?.status ?? data?.status ?? "不清楚");
    if (status !== last) console.log(`${Math.round((Date.now() - began) / 1000)} 秒：${status}`);
    const settled = Date.now() - began > 30_000 && status === last; // 刚点启动时，看到的可能还是上一次的状态
    last = status;
    if (settled && /fail|error/i.test(status)) throw new Error(`没启动起来：${status}。用 logs 看原因`);
    if (settled && /^running$/i.test(status)) return void console.log(`可以打开了：${data.host}`);
  }
  throw new Error("等了 20 分钟还没启动好");
}

async function logs(name: string, type: string): Promise<void> {
  const owner = (await must("GET", "/users/me")).username as string;
  const data = await must("GET", `/studios/${owner}/${name}/logs/${type}?page_size=200`);
  const lines: unknown[] = data?.logs ?? data?.items ?? data?.list ?? [];
  console.log(hide(lines.length ? lines.map(line => typeof line === "string" ? line : JSON.stringify(line)).join("\n") : JSON.stringify(data).slice(0, 4_000)));
}

const [command, name, ...rest] = process.argv.slice(2);
try {
  if (command === "up" && name && rest[0]) await up(name, rest[0], rest[1]);
  else if (command === "logs" && name) await logs(name, rest[0] ?? "run");
  else console.log("用法见这个文件开头");
} catch (error) {
  console.log(hide(String((error as Error).message ?? error)));
  process.exitCode = 1;
}
