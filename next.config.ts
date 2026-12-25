import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  // 数据文件在运行时读取，打包时要一起带上
  outputFileTracingIncludes: { "/**": ["./data/**/*"] },
  // 这几个包不打进去，运行时直接从 node_modules 引用：里面有可有可无的依赖（例如 ws），打包时找不到会报错
  serverExternalPackages: ["langchain", "@langchain/core", "@langchain/langgraph", "@langchain/deepseek", "@langchain/openai", "langsmith"],
  poweredByHeader: false,
  // 不要自动往项目里写给 AI 看的说明文件
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
