/** 零内核本机自用终端轻量 CLI（通过 stdio 行分隔 JSON 驱动原生 PtySession，不初始化 OMP 会话）。 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as readline from "node:readline";
import { Process, PtySession } from "@oh-my-pi/pi-natives";

const DEFAULT_COLS = 100;
const DEFAULT_ROWS = 28;
const FLUSH_INTERVAL_MS = 16;
const MAX_BATCH_CHARS = 32 * 1024;

/** 来自桌面主进程的控制命令帧。 */
type LocalPtyInbound =
  | { /** 启动本机 Shell。 */ op: "open"; /** 初始工作目录。 */ cwd?: string; /** 初始列数。 */ cols?: number; /** 初始行数。 */ rows?: number }
  | { /** 写入用户输入。 */ op: "write"; /** 输入内容。 */ data: string }
  | { /** 调整终端尺寸。 */ op: "resize"; /** 列数。 */ cols: number; /** 行数。 */ rows: number }
  | { /** 立即关闭并回收进程树。 */ op: "kill" };

/** 写入一行 JSON 事件至 stdout。 */
function send(payload: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

/** 解析当前平台的默认交互 Shell 与启动参数。 */
function resolveDefaultShell(): { /** 可执行程序路径。 */ application: string; /** 启动参数。 */ args: string[]; /** 界面短名称。 */ label: string } {
  if (process.platform === "win32") {
    const comspec = process.env.COMSPEC || "cmd.exe";
    const pwsh = "pwsh.exe";
    const powershell = "powershell.exe";
    const systemRoot = process.env.SystemRoot || "C:\\Windows";
    const psPath = path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", powershell);
    if (fs.existsSync(psPath)) return { application: psPath, args: ["-NoLogo"], label: "powershell" };
    return { application: comspec || pwsh, args: [], label: path.basename(comspec, ".exe") || "cmd" };
  }
  const candidates = [process.env.SHELL, "/bin/zsh", "/bin/bash", "/bin/sh"].filter((v): v is string => Boolean(v));
  const shell = candidates.find((candidate) => fs.existsSync(candidate)) ?? "/bin/sh";
  const label = path.basename(shell) || "sh";
  const args = label === "zsh" || label === "bash" ? ["-l"] : [];
  return { application: shell, args, label };
}

/** 构造干净的本机终端环境变量（去除非交互与 Worker 专属变量）。 */
function buildLocalShellEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") env[key] = value;
  }
  delete env.PI_NO_PTY;
  delete env.PI_NOTIFICATIONS;
  delete env.CI;
  delete env.NO_COLOR;
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  return env;
}

/** 解析存在的工作目录，缺失时回退至用户主目录。 */
function resolveCwd(requested?: string): string {
  if (requested) {
    const resolved = path.resolve(requested);
    try {
      if (fs.statSync(resolved).isDirectory()) return resolved;
    } catch {
      // 回退至用户目录
    }
  }
  return os.homedir();
}

/** Windows 伪控制台是独立辅助进程的子进程，不一定随目标 Shell 退出。 */
async function exitLocalPty(code: number): Promise<never> {
  if (process.platform === "win32") {
    const children = Process.fromPid(process.pid)?.children();
    if (children?.length) {
      await Promise.all(children.map(child => {
        child.killTree();
        return child.waitForExit();
      }));
    }
  }
  process.exit(code);
}

/** 运行单实例本机自用终端；主进程断开或发送 kill 时立即清理整个进程树。 */
export async function runLocalPtyCli(): Promise<void> {
  let pty: PtySession | null = null;
  let ptyDone: Promise<void> | undefined;
  let pid: number | undefined;
  let closing = false;
  let buffer = "";
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (!buffer) return;
    const chunk = buffer;
    buffer = "";
    send({ type: "data", chunk });
  };

  const terminateShell = () => {
    const targetPid = pid ?? pty?.pid();
    if (targetPid && targetPid > 0) {
      try {
        Process.fromPid(targetPid)?.killTree();
      } catch {
        // 忽略已退出
      }
    }
    try {
      pty?.kill();
    } catch {
      // 忽略已退出
    }
  };

  const cleanupAndExit = (code = 0) => {
    if (closing) return;
    closing = true;
    flush();
    terminateShell();
    if (ptyDone) void ptyDone.then(() => exitLocalPty(code));
    else void exitLocalPty(code);
  };

  process.on("SIGINT", () => cleanupAndExit(0));
  process.on("SIGTERM", () => cleanupAndExit(0));

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("close", () => cleanupAndExit(0));
  process.stdin.on("end", () => cleanupAndExit(0));

  const startShell = (msg: Extract<LocalPtyInbound, { op: "open" }>) => {
    if (pty || closing) return;
    const { application, args, label } = resolveDefaultShell();
    const cwd = resolveCwd(msg.cwd);
    const cols = typeof msg.cols === "number" && msg.cols >= 2 ? Math.floor(msg.cols) : DEFAULT_COLS;
    const rows = typeof msg.rows === "number" && msg.rows >= 2 ? Math.floor(msg.rows) : DEFAULT_ROWS;
    pty = new PtySession();

    ptyDone = pty.startArgv(
      { application, args, cwd, env: buildLocalShellEnv(), cols, rows },
      (error, chunk) => {
        if (error || !chunk || closing) return;
        buffer += chunk;
        if (buffer.length >= MAX_BATCH_CHARS) flush();
        else if (!timer) timer = setTimeout(flush, FLUSH_INTERVAL_MS);
      },
      (error, spawnedPid) => {
        if (error) {
          send({ type: "error", message: error.message });
          cleanupAndExit(1);
          return;
        }
        pid = spawnedPid;
        if (closing) terminateShell();
        else send({ type: "opened", pid: spawnedPid, shell: label, cwd });
      },
    ).then((result) => {
      flush();
      if (!closing) {
        closing = true;
        send({ type: "exit", exitCode: result.exitCode, cancelled: result.cancelled });
        return exitLocalPty(0);
      }
    }).catch((error: unknown) => {
      flush();
      if (!closing) {
        closing = true;
        send({ type: "error", message: error instanceof Error ? error.message : String(error) });
        return exitLocalPty(1);
      }
    });
  };

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: LocalPtyInbound;
    try {
      msg = JSON.parse(trimmed) as LocalPtyInbound;
    } catch {
      return;
    }
    if (msg.op === "open") {
      startShell(msg);
    } else if (msg.op === "write" && pty && typeof msg.data === "string") {
      try { pty.write(msg.data); } catch { /* 忽略已关闭 */ }
    } else if (msg.op === "resize" && pty && msg.cols >= 2 && msg.rows >= 2) {
      try { pty.resize(Math.floor(msg.cols), Math.floor(msg.rows)); } catch { /* 忽略已关闭 */ }
    } else if (msg.op === "kill") {
      cleanupAndExit(0);
    }
  });

  // 通知主进程轻量 PTY 宿主已就绪接收 open 命令。
  send({ type: "ready" });
}
