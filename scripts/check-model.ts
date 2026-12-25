// 试通 DeepSeek：npm run check:model。只打印结果，不打印 Key。
import { ChatDeepSeek } from "@langchain/deepseek";
import { createAgent, tool } from "langchain";
import { z } from "zod";

if (!process.env.DEEPSEEK_API_KEY) {
  console.log("还没填 Key。打开项目里的 .env.local，填在 DEEPSEEK_API_KEY= 后面，保存后再跑一次。");
  process.exit(1);
}

const model = (name: string, extra: object = {}) =>
  new ChatDeepSeek({ model: name, temperature: 0, maxRetries: 0, timeout: 60_000, modelKwargs: { thinking: { type: "disabled" }, ...extra } });

const clock = tool(() => "2026-12-22 是周二", { name: "date", description: "查某天是周几", schema: z.object({ day: z.string() }) });

const checks: [string, () => Promise<boolean>][] = ["deepseek-flash", "deepseek-v4-pro"].flatMap((name): [string, () => Promise<boolean>][] => [
  [`${name}：按格式回答`, async () => {
    const r = await model(name, { response_format: { type: "json_object" } }).invoke("只输出 JSON，格式 {\"ok\":true}");
    return JSON.parse(r.text).ok === true;
  }],
  [`${name}：查完资料还能接着回答`, async () => {
    const agent = createAgent({ model: model(name), tools: [clock] });
    const r = await agent.invoke({ messages: [{ role: "user", content: "用 date 工具查 2026-12-22 是周几，只回答周几" }] });
    return r.messages.some(m => m.type === "tool") && /周二|星期二/.test(r.messages.at(-1)!.text);
  }],
]);

const results = await Promise.all(checks.map(async ([title, run]) => {
  const t = Date.now();
  const [ok, why] = await run().then(ok => [ok, ok ? "" : "回答不对"], e => [false, String(e?.message ?? e).slice(0, 160)]);
  return `${ok ? "通过" : "没过"}  ${title}  ${((Date.now() - t) / 1000).toFixed(1)} 秒  ${why}`;
}));
console.log(results.join("\n"));
process.exitCode = results.every(r => r.startsWith("通过")) ? 0 : 1;
