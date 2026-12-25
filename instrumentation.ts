// 服务器启动时，Next.js 会调一次 register()
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // 等 src/agent/graph.ts 写好再打开这两行
  // const { startWork } = await import("./src/server/work");
  // startWork();
}
