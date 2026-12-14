/** 用隔离 Chromium 运行真实 React 表单卡，观察控件、回包和超时。 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../../", import.meta.url));
const tmp = join(root, "attachments/.tmp");
const require = createRequire(join(root, "apps/desktop/package.json"));

it("含密码表单不展示任何原始内容，也不在超时后回传；独立密文控件仍可提交", async () => {
  mkdirSync(tmp, { recursive: true });
  const cwd = mkdtempSync(join(tmp, "form-card-"));
  try {
    await build({
      stdin: {
        contents: `
          import { createRoot } from "react-dom/client";
          import { LockedCard } from "./dialogs/LockedCard.tsx";
          const mode = new URL(location.href).searchParams.get("mode");
          const identity = { requestId: "fixture", sessionId: "session", leaseEpoch: 1, workerInstanceId: "worker" };
          const blocked = '<form><p>不应展示的正文</p><input name="public" value="不应提交的默认值"><fieldset disabled><input name="pwd" type="&#112;ASSword" value="合成默认密码"></fieldset></form>';
          const request = mode === "secret"
            ? { ...identity, primitive: "input", title: "独立密文输入", secret: true }
            : { ...identity, primitive: "formDialog", timeoutMs: 1000,
                html: mode === "blocked" ? blocked : '<form><input name="note" value="普通表单默认值"></form>' };
          window.replies = [];
          createRoot(document.querySelector("main")).render(
            <LockedCard request={request} respond={async ({ result }) => window.replies.push(result)} />,
          );
        `,
        loader: "tsx",
        resolveDir: join(root, "apps/web/src"),
      },
      bundle: true,
      jsx: "automatic",
      outfile: join(cwd, "card.js"),
    });
    writeFileSync(
      join(cwd, "index.html"),
      '<link rel="stylesheet" href="card.css"><main></main><script src="card.js"></script>',
    );
    writeFileSync(
      join(cwd, "main.cjs"),
      `
      const { app, BrowserWindow } = require("electron");
      app.whenReady().then(() => {
        const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
        window.loadFile("index.html", { search: "mode=blocked" });
      });
      `,
    );
    const app = await electron.launch({
      cwd,
      executablePath: require("electron") as string,
      env: {
        ...(process.env.PATH && { PATH: process.env.PATH }),
        ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }),
        HOME: cwd,
        USERPROFILE: cwd,
        APPDATA: cwd,
        LOCALAPPDATA: cwd,
        TEMP: cwd,
        TMP: cwd,
      },
      args: [
        join(cwd, "main.cjs"),
        `--user-data-dir=${join(cwd, "profile")}`,
        "--disable-background-networking",
      ],
      timeout: 8000,
    });
    try {
      const page = await app.firstWindow();
      page.setDefaultTimeout(2500);
      await page.clock.install();
      const load = (mode: string) => {
        const url = pathToFileURL(join(cwd, "index.html"));
        url.searchParams.set("mode", mode);
        return page.goto(url.href);
      };
      await load("blocked");
      await page.getByRole("alert").filter({ hasText: /密码/ }).waitFor();
      expect(await page.locator("input, textarea, select").count()).toBe(0);
      expect(await page.getByRole("button", { name: "提交表单" }).count()).toBe(0);
      expect(await page.locator("main").textContent()).not.toMatch(/不应展示的正文|合成默认密码/);
      await page.clock.runFor(1500);
      const replies = () => page.evaluate("window.replies");
      expect(await replies()).toEqual([]);
      await page.getByRole("button", { name: "取消" }).click();
      expect(await replies()).toEqual([{ kind: "cancelled" }]);

      await load("normal");
      await page.getByRole("button", { name: "提交表单" }).waitFor();
      await page.clock.runFor(1500);
      expect(await replies()).toEqual([
        { kind: "submit", data: { note: "普通表单默认值" }, timedOut: true },
      ]);

      await load("secret");
      const secret = page.getByLabel("独立密文输入");
      expect(await secret.getAttribute("type")).toBe("password");
      await secret.fill("隔离密文输入");
      await page.getByRole("button", { name: "提交输入" }).click();
      expect(await replies()).toEqual([{ kind: "submit", value: "隔离密文输入" }]);
      expect(await secret.inputValue()).toBe("");
    } finally {
      await app.close();
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
