import type { NextConfig } from "next";
import { resolve } from "node:path";

const config: NextConfig = {
  output: "export",
  agentRules: false,
  devIndicators: false,
  turbopack: { root: resolve(__dirname, "..") },
};

export default config;
