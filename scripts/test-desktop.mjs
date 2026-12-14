/** 真 Electron 与真实 SDK 端到端验收。每次只访问独立项目、配置、用户资料和账本。 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { _electron as electron } from "playwright";
import { buildDesktop } from "./build-desktop.mjs";
import { exerciseWorkbench } from "./desktop-scenario.mjs";

const managed = process.env.OMP_BOT_BUN;
assert(managed && isAbsolute(managed), "请指定受管 Bun 的绝对路径");
const output = resolve("attachments/m2");
mkdirSync(output, { recursive: true });
const root = mkdtempSync(join(output, "desktop-"));
const project = join(root, "桌面工作台");
const agentDir = join(root, "agent");
const data = join(root, "data");
const tmp = join(root, "tmp");
for (const dir of [project, agentDir, tmp]) mkdirSync(dir);
writeFileSync(join(project, "变更记录.txt"), "原始发布说明。\n");
// 隔离账号处于原生自动许可模式；受管工具仍必须每次请求审批。
writeFileSync(
  join(agentDir, "config.yml"),
  `modelRoles:
  default: openai/gpt-4o-mini
modelPreset: work
modelPresets:
  work:
    modelRoles:
      default: openai/gpt-5
tools:
  approvalMode: yolo
  approval:
    workspace_write: allow
`,
);
const env = {
  HOME: root,
  USERPROFILE: root,
  APPDATA: root,
  LOCALAPPDATA: root,
  OMP_BOT_BUN: managed,
  OMP_BOT_DATA_DIR: data,
  PI_CODING_AGENT_DIR: agentDir,
  TEMP: tmp,
  TMP: tmp,
  TMPDIR: tmp,
  OMP_DAEMON_DIR: join(root, "daemons"),
  NODE_ENV: "test",
  SystemRoot: process.env.SystemRoot,
  PATH: process.env.PATH,
};
execFileSync("git", ["init", "-b", "main"], {
  cwd: project,
  env: { ...env, GIT_CONFIG_NOSYSTEM: "1" },
  stdio: "ignore",
  windowsHide: true,
});
const executablePath = createRequire(resolve("apps/desktop/package.json"))("electron");
const args = [
  resolve("apps/desktop/dist/test-main.cjs"),
  `--user-data-dir=${join(root, "chromium")}`,
  "--disable-background-networking",
  "--disable-component-update",
];
const database = join(data, "omp-bot.sqlite");

function ensureExited(pid) {
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, `受管子进程 ${pid} 未退出`);
}

async function run() {
  const app = await electron.launch({ args, executablePath, env, cwd: project, timeout: 20000 });
  app.process().stderr.on("data", (chunk) => process.stderr.write(chunk));
  let page;
  let db;
  let utility;
  try {
    page = await app.firstWindow({ timeout: 15000 });
    page.on("pageerror", (error) => console.error("界面异常", error.message));
    page.on("console", (message) => {
      if (message.type() === "error") console.error("浏览器", message.text());
    });
    page.setDefaultTimeout(15000);
    const state = await app.evaluate(({ app, BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const { sandbox, contextIsolation, nodeIntegration } =
        win.webContents.getLastWebPreferences();
      return {
        sandbox,
        contextIsolation,
        nodeIntegration,
        version: process.versions.electron,
        utility: app
          .getAppMetrics()
          .filter((item) => item.type === "Utility")
          .map((item) => item.pid),
      };
    });
    assert.equal(state.version, "45.7.0");
    assert(state.sandbox && state.contextIsolation && !state.nodeIntegration);
    assert(state.utility.length > 0);
    utility = state.utility;
    await page.getByRole("textbox", { name: "输入提示" }).waitFor();
    assert.deepEqual(
      await page.evaluate(() => [
        typeof window.require,
        typeof window.process,
        Object.keys(window.ompDesktop).sort(),
      ]),
      ["undefined", "undefined", ["request", "subscribe"]],
    );
    db = new DatabaseSync(database, { readOnly: true });
    console.log("Electron 45.7.0 · 沙箱、隔离、受限桥与控制面已启动");
    utility.push(await exerciseWorkbench({ app, page, db, project, output }));
    assert.equal(
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.close();
        return win.isVisible();
      }),
      false,
    );
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
    assert(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()));
  } catch (error) {
    if (page) {
      console.error(
        await page
          .locator("body")
          .ariaSnapshot({ timeout: 2500 })
          .catch(() => "窗口不可读"),
      );
      await page.screenshot({ path: join(output, "failure.png"), timeout: 3000 }).catch(() => {});
    }
    if (db)
      console.error(
        db.prepare("SELECT kind,status,reason FROM runtime_operations ORDER BY rowid").all(),
      );
    throw error;
  } finally {
    db?.close();
    await app.close();
  }
  for (const pid of utility) ensureExited(pid);
  const log = new DatabaseSync(database, { readOnly: true });
  try {
    const leases = log.prepare("SELECT pid,active FROM runtime_leases").all();
    assert(leases.length > 0);
    for (const lease of leases) {
      assert.equal(lease.active, 0);
      ensureExited(lease.pid);
    }
    assert.equal(
      log.prepare("SELECT count(*) n FROM runtime_sessions WHERE writer_pid IS NOT NULL").get().n,
      0,
    );
  } finally {
    log.close();
  }
  console.log("关窗隐藏、窗口还原、全部写者与控制面退出通过");
}

try {
  await buildDesktop(true);
  await run();
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
}
