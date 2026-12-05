import { loadEnvConfig } from "@next/env";
import { importAllCreations, importCreation, importError } from "../src/lib/creator-import";
loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
async function main() {
  const secret = process.env.ZHIHU_ACCESS_SECRET?.trim();
  const args = process.argv.slice(2);
  if (args.length !== 1) throw new Error("用法：npm run creator:import -- --all 或 作品链接");
  if (!secret) throw new Error("本地尚未配置知乎凭证");
  if (args[0] === "--all") console.log("本人作品同步结果", await importAllCreations(secret));
  else console.log("本人作品待发布版本", await importCreation(args[0],secret));
}
main().catch(error => { console.error(importError(error)); process.exitCode=1; });
