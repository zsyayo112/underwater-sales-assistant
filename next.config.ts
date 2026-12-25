import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  // 数据文件在运行时读取，打包时要一起带上
  outputFileTracingIncludes: { "/**": ["./data/**/*"] },
  poweredByHeader: false,
};

export default config;
