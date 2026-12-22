import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, expect, test } from "@playwright/test";
import type { DesktopRendererState } from "@omp-bot/protocol";
import type { DesktopDiagnostics, OmpDesktopApi } from "../src/shared";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(desktopDir, "../..");
const unpackedSourceDir = path.join(desktopDir, "release", "win-unpacked");
const e2eRootDir = path.join(repoRoot, "out", "m0-2", "e2e-clean");

interface WindowWithDesktopApi {
  ompDesktop?: OmpDesktopApi;
  require?: unknown;
  process?: unknown;
  Buffer?: unknown;
}

function listProcessesFromDir(dirPath: string): Array<{ pid: number; name: string; exe: string }> {
  const normalized = path.resolve(dirPath).toLowerCase().replace(/'/g, "''");
  const script = [
    "$target = '" + normalized + "'",
    "$procs = Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.ToLower().StartsWith($target) } | Select-Object @{n='pid';e={$_.ProcessId}}, @{n='name';e={$_.Name}}, @{n='exe';e={$_.ExecutablePath}}",
    "if ($null -eq $procs) { '[]' } else { ConvertTo-Json -InputObject @($procs) -Compress }",
  ].join("; ");
  const raw = execFileSync("powershell.exe", ["-NoProfile", "-Command", script], {
    encoding: "utf8",
  }).trim();
  if (!raw || raw === "[]") {
    return [];
  }
  const parsed = JSON.parse(raw) as unknown;
  return Array.isArray(parsed)
    ? (parsed as Array<{ pid: number; name: string; exe: string }>)
    : [parsed as { pid: number; name: string; exe: string }];
}

function isPidAlive(pid: number): boolean {
  const script = `if (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) { '1' } else { '0' }`;
  const raw = execFileSync("powershell.exe", ["-NoProfile", "-Command", script], {
    encoding: "utf8",
  }).trim();
  return raw === "1";
}

async function waitForZeroLeftovers(
  dirPath: string,
  watchedPids: readonly number[],
  timeoutMs = 8_000,
): Promise<{ dirProcs: Array<{ pid: number; name: string; exe: string }>; alivePids: number[] }> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const dirProcs = listProcessesFromDir(dirPath);
    const alivePids = watchedPids.filter((pid) => pid > 0 && isPidAlive(pid));
    if (dirProcs.length === 0 && alivePids.length === 0) {
      return { dirProcs, alivePids };
    }
    if (Date.now() >= deadline) {
      return { dirProcs, alivePids };
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function prepareCleanCopy(label: string): Promise<{
  appDir: string;
  exePath: string;
  homeDir: string;
  userDataDir: string;
  workspaceA: string;
  workspaceB: string;
  env: Record<string, string>;
}> {
  const runDir = path.join(e2eRootDir, `${label}-${Date.now()}`);
  const appDir = path.join(runDir, "app");
  const homeDir = path.join(runDir, "home");
  const agentDir = path.join(runDir, "agent");
  const daemonDir = path.join(runDir, "daemon");
  const userDataDir = path.join(runDir, "userdata");
  const tmpDir = path.join(runDir, "tmp");
  const workspaceA = path.join(runDir, "workspace-a");
  const workspaceB = path.join(runDir, "workspace-b");

  await fsp.mkdir(runDir, { recursive: true });
  await Promise.all(
    [homeDir, agentDir, daemonDir, userDataDir, tmpDir, workspaceA, workspaceB].map((dir) =>
      fsp.mkdir(dir, { recursive: true }),
    ),
  );
  await fsp.writeFile(
    path.join(agentDir, "config.yml"),
    JSON.stringify({ setupVersion: 3, update: { auto: false }, startup: { checkUpdate: false } }, null, 2),
    "utf8",
  );
  await fsp.cp(unpackedSourceDir, appDir, { recursive: true });

  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") {
      env[key] = value;
    }
  }
  delete env.OMP_RUNTIME_DIR;
  delete env.ELECTRON_RENDERER_URL;
  env.OMP_HEADLESS_TEST = "1";
  env.OMP_USER_DATA_DIR = userDataDir;
  env.HOME = homeDir;
  env.USERPROFILE = homeDir;
  env.PI_CODING_AGENT_DIR = agentDir;
  env.OMP_DAEMON_DIR = daemonDir;
  env.TEMP = tmpDir;
  env.TMP = tmpDir;

  return {
    appDir,
    exePath: path.join(appDir, "omp-bot.exe"),
    homeDir,
    userDataDir,
    workspaceA,
    workspaceB,
    env,
  };
}

test.describe("M0.2 packaged Electron clean-dir verification", () => {
  test.beforeAll(() => {
    expect(fs.existsSync(path.join(unpackedSourceDir, "omp-bot.exe"))).toBe(true);
    expect(fs.existsSync(path.join(unpackedSourceDir, "resources", "omp", "bundle.json"))).toBe(true);
  });

  test("launches cleanly from isolated D-drive dir, verifies sandbox + live omp.exe ConPTY/TSP + G1 ownership, and exits with 0 leftovers", async () => {
    const clean = await prepareCleanCopy("pass");
    const watchedPids: number[] = [];

    const electronApp = await electron.launch({
      executablePath: clean.exePath,
      env: clean.env,
    });

    try {
      const mainPid = electronApp.process().pid;
      if (typeof mainPid === "number") {
        watchedPids.push(mainPid);
      }

      const page = await electronApp.firstWindow();
      await page.waitForLoadState("domcontentloaded");

      const isVisible = await electronApp.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        return win ? win.isVisible() : false;
      });
      expect(isVisible).toBe(false);

      const sandboxGlobals = await page.evaluate(() => {
        const w = window as unknown as WindowWithDesktopApi;
        return {
          hasRequire: typeof w.require !== "undefined",
          hasProcess: typeof w.process !== "undefined",
          hasBuffer: typeof w.Buffer !== "undefined",
          hasOmpDesktop: typeof w.ompDesktop === "object" && w.ompDesktop !== null,
          hasIpcRendererExposed:
            typeof w.ompDesktop === "object" &&
            w.ompDesktop !== null &&
            "ipcRenderer" in (w.ompDesktop as unknown as Record<string, unknown>),
        };
      });
      expect(sandboxGlobals).toEqual({
        hasRequire: false,
        hasProcess: false,
        hasBuffer: false,
        hasOmpDesktop: true,
        hasIpcRendererExposed: false,
      });

      await expect
        .poll(
          async () =>
            page.evaluate(async () => {
              const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
              return api.getDiagnostics();
            }),
          { timeout: 25_000 },
        )
        .toMatchObject({
          runtimeVerified: true,
          runtimeError: null,
          security: {
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
          },
        });

      const initialDiag: DesktopDiagnostics = await page.evaluate(async () => {
        const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
        return api.getDiagnostics();
      });
      expect(initialDiag.utilityPid).toBeGreaterThan(0);
      if (initialDiag.utilityPid) {
        watchedPids.push(initialDiag.utilityPid);
      }

      const openA = await page.evaluate(async (cwd) => {
        const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
        return api.openSlot({ rootId: "root-a", cwd });
      }, clean.workspaceA);
      expect(openA.ok).toBe(true);
      expect(openA.slot?.rootId).toBe("root-a");
      expect(openA.slot?.pid).toBeGreaterThan(0);
      if (openA.slot?.pid) {
        watchedPids.push(openA.slot.pid);
      }

      await expect
        .poll(
          async () =>
            page.evaluate(async () => {
              const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
              const st: DesktopRendererState = await api.getState();
              const slot = st.slots.find((item) => item.rootId === "root-a");
              const hasComposer =
                st.activeSurface !== null &&
                "dock/composer/composer/line/input" in st.activeSurface.nodes;
              return {
                slotState: slot?.state ?? null,
                surfaceStatus: st.activeSurface?.status ?? null,
                lastSeq: st.activeSurface?.lastSeq ?? 0,
                hasComposer,
              };
            }),
          { timeout: 25_000 },
        )
        .toEqual({
          slotState: "ready",
          surfaceStatus: "open",
          lastSeq: expect.any(Number),
          hasComposer: true,
        });

      const stateReady: DesktopRendererState = await page.evaluate(async () => {
        const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
        return api.getState();
      });
      const slotA = stateReady.slots.find((item) => item.rootId === "root-a")!;
      const surfaceId = stateReady.activeSurface!.id;
      const staleEpochBeforeRefresh = slotA.epoch;

      const beginRes = await page.evaluate(async () => {
        const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
        return api.beginRefresh();
      });
      expect(beginRes.ok).toBe(true);

      const writeDuringRefresh = await page.evaluate(
        async ({ hostInstance, windowId, epoch, sf }) => {
          const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
          return api.submitWrite({
            kind: "send",
            ownership: {
              hostInstance,
              rootId: "root-a",
              windowId,
              epoch,
              requestId: "req-during-refresh",
            },
            surfaceId: sf,
            nodeId: "dock/composer/composer/line/input",
            text: "should-be-blocked-during-refresh",
          });
        },
        {
          hostInstance: slotA.hostInstance,
          windowId: stateReady.windowId,
          epoch: staleEpochBeforeRefresh,
          sf: surfaceId,
        },
      );
      expect(writeDuringRefresh.ok).toBe(false);
      expect(writeDuringRefresh.reason).toBe("window-refreshing");

      const endRes = await page.evaluate(async () => {
        const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
        return api.completeRefresh();
      });
      expect(endRes.ok).toBe(true);

      const stateAfterRefresh: DesktopRendererState = await page.evaluate(async () => {
        const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
        return api.getState();
      });
      const postRefreshEpoch = stateAfterRefresh.slots.find((item) => item.rootId === "root-a")!.epoch;
      expect(postRefreshEpoch).toBeGreaterThan(staleEpochBeforeRefresh);

      const staleWriteAfterRefresh = await page.evaluate(
        async ({ hostInstance, windowId, staleEpoch, sf }) => {
          const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
          return api.submitWrite({
            kind: "send",
            ownership: {
              hostInstance,
              rootId: "root-a",
              windowId,
              epoch: staleEpoch,
              requestId: "req-stale-after-refresh",
            },
            surfaceId: sf,
            nodeId: "dock/composer/composer/line/input",
            text: "stale-epoch-blocked",
          });
        },
        {
          hostInstance: slotA.hostInstance,
          windowId: stateReady.windowId,
          staleEpoch: staleEpochBeforeRefresh,
          sf: surfaceId,
        },
      );
      expect(staleWriteAfterRefresh.ok).toBe(false);
      expect(staleWriteAfterRefresh.reason).toBe("epoch-mismatch");

      const approvalReg1 = await page.evaluate(async () => {
        const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
        return api.registerApproval({
          rootId: "root-a",
          approvalId: "appr-1",
          nodePath: "layer/approval/allow",
        });
      });
      expect(approvalReg1.ok).toBe(true);

      const approvalReg2 = await page.evaluate(async () => {
        const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
        return api.registerApproval({
          rootId: "root-a",
          approvalId: "appr-2",
          nodePath: "layer/approval/allow",
        });
      });
      expect(approvalReg2.ok).toBe(true);

      const approve1 = await page.evaluate(
        async ({ hostInstance, windowId, epoch, sf }) => {
          const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
          return api.submitWrite({
            kind: "approval",
            ownership: {
              hostInstance,
              rootId: "root-a",
              windowId,
              epoch,
              requestId: "req-appr-1",
              approvalId: "appr-1",
            },
            surfaceId: sf,
            nodePath: "layer/approval/allow",
            decision: "allow",
          });
        },
        {
          hostInstance: slotA.hostInstance,
          windowId: stateReady.windowId,
          epoch: postRefreshEpoch,
          sf: surfaceId,
        },
      );
      expect(approve1.ok).toBe(true);

      const replayApprove1 = await page.evaluate(
        async ({ hostInstance, windowId, epoch, sf }) => {
          const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
          return api.submitWrite({
            kind: "approval",
            ownership: {
              hostInstance,
              rootId: "root-a",
              windowId,
              epoch,
              requestId: "req-appr-1-replay",
              approvalId: "appr-1",
            },
            surfaceId: sf,
            nodePath: "layer/approval/allow",
            decision: "allow",
          });
        },
        {
          hostInstance: slotA.hostInstance,
          windowId: stateReady.windowId,
          epoch: postRefreshEpoch,
          sf: surfaceId,
        },
      );
      expect(replayApprove1.ok).toBe(false);
      expect(replayApprove1.reason).toBe("approval-already-settled");

      const openB = await page.evaluate(async (cwd) => {
        const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
        return api.openSlot({ rootId: "root-b", cwd });
      }, clean.workspaceB);
      expect(openB.ok).toBe(true);
      if (openB.slot?.pid) {
        watchedPids.push(openB.slot.pid);
      }

      const crossRootWrite = await page.evaluate(
        async ({ hostInstance, windowId, epoch, sf }) => {
          const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
          return api.submitWrite({
            kind: "send",
            ownership: {
              hostInstance,
              rootId: "root-a",
              windowId,
              epoch,
              requestId: "req-cross-root-after-open-b",
            },
            surfaceId: sf,
            nodeId: "dock/composer/composer/line/input",
            text: "cross-root-must-fail",
          });
        },
        {
          hostInstance: slotA.hostInstance,
          windowId: stateReady.windowId,
          epoch: postRefreshEpoch,
          sf: surfaceId,
        },
      );
      expect(crossRootWrite.ok).toBe(false);

      const bodyText = await page.locator("body").innerText();
      expect(bodyText).toContain("omp-bot 3.0");
      expect(bodyText).toContain("root-a");
    } finally {
      await electronApp.close();
    }

    const leftovers = await waitForZeroLeftovers(clean.appDir, watchedPids);
    expect(leftovers.dirProcs).toEqual([]);
    expect(leftovers.alivePids).toEqual([]);
  });

  test("enters read-only error state and spawns 0 omp.exe when packaged conpty.dll is tampered by 1 byte", async () => {
    const clean = await prepareCleanCopy("tampered");
    const conptyDll = path.join(clean.appDir, "resources", "omp", "conpty", "conpty.dll");
    const originalBytes = await fsp.readFile(conptyDll);
    originalBytes[originalBytes.length - 1] = (originalBytes[originalBytes.length - 1]! ^ 0xff) & 0xff;
    await fsp.writeFile(conptyDll, originalBytes);

    const watchedPids: number[] = [];
    const electronApp = await electron.launch({
      executablePath: clean.exePath,
      env: clean.env,
    });

    try {
      const mainPid = electronApp.process().pid;
      if (typeof mainPid === "number") {
        watchedPids.push(mainPid);
      }

      const page = await electronApp.firstWindow();
      await page.waitForLoadState("domcontentloaded");

      await expect
        .poll(
          async () =>
            page.evaluate(async () => {
              const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
              return api.getDiagnostics();
            }),
          { timeout: 20_000 },
        )
        .toMatchObject({
          runtimeVerified: false,
          activePids: [],
        });

      const diag: DesktopDiagnostics = await page.evaluate(async () => {
        const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
        return api.getDiagnostics();
      });
      expect(diag.runtimeError ?? "").toMatch(/SHA-256/i);
      if (diag.utilityPid) {
        watchedPids.push(diag.utilityPid);
      }

      const openAttempt = await page.evaluate(async (cwd) => {
        const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
        return api.openSlot({ rootId: "root-blocked", cwd });
      }, clean.workspaceA);
      expect(openAttempt.ok).toBe(false);

      const postDiag: DesktopDiagnostics = await page.evaluate(async () => {
        const api = (window as unknown as WindowWithDesktopApi).ompDesktop!;
        return api.getDiagnostics();
      });
      expect(postDiag.activePids).toEqual([]);
    } finally {
      await electronApp.close();
    }

    const leftovers = await waitForZeroLeftovers(clean.appDir, watchedPids);
    expect(leftovers.dirProcs).toEqual([]);
    expect(leftovers.alivePids).toEqual([]);
  });
});
