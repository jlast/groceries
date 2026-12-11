import type { NextConfig } from "next";
const config: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["@modelcontextprotocol/sdk"],
  poweredByHeader: false,
  devIndicators: false,
  outputFileTracingExcludes: { "*": ["./data/**", "./.env*", "./.git/**", "./tests/**", "./e2e/**"] },
};
export default config;
