/** 在用户启动目录启动桌面，而非将子包目录误作项目。 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const electron = createRequire(resolve("apps/desktop/package.json"))("electron");
const child = spawn(electron, [resolve("apps/desktop/dist/main.cjs")], { stdio: "inherit" });
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
