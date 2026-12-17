/** 桌面主进程托管的零内核本机多标签终端（调用编译单文件 Worker 的 --local-pty 轻量入口，0 会话 Worker）。 */
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as os from 'node:os';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import type { BrowserWindow } from 'electron';
import type { LocalTerminalEvent, LocalTerminalInfo } from '../shared/terminal';

/** 单个受管本机终端子进程记录。 */
interface ManagedLocalPty {
  /** 终端唯一标识。 */ readonly id: string;
  /** 归属会话标识。 */ readonly chatId: string;
  /** 轻量 --local-pty 宿主进程。 */ readonly child: ChildProcessByStdio<Writable, Readable, null>;
  /** 等待子进程彻底退出的 Promise。 */ readonly exited: Promise<void>;
  /** 元数据快照。 */ info?: LocalTerminalInfo;
  /** 是否正在关闭。 */ closing: boolean;
}

const OPEN_TIMEOUT_MS = 10_000;
const KILL_GRACE_MS = 1_500;

/** 构造与主进程解耦的本机多标签终端管理器，确保关闭标签与应用退出时零残留。 */
export function createLocalTerminals(
  win: BrowserWindow,
  workerExecutable: string,
  nativesDir: string | undefined,
  resolveAllowedCwd: (chatId: string, requestedCwd: string) => string,
) {
  const terminals = new Map<string, ManagedLocalPty>();

  const emit = (event: LocalTerminalEvent) => {
    if (!win.isDestroyed()) win.webContents.send('terminal:event', event);
  };

  const stopEntry = async (entry: ManagedLocalPty): Promise<void> => {
    if (entry.closing) {
      await entry.exited;
      return;
    }
    entry.closing = true;
    terminals.delete(entry.id);
    try {
      if (!entry.child.stdin.destroyed) {
        entry.child.stdin.write(`${JSON.stringify({ op: 'kill' })}\n`);
        entry.child.stdin.end();
      }
    } catch {
      // 管道已关闭时忽略
    }
    const timer = setTimeout(() => {
      try { entry.child.kill('SIGKILL'); } catch { /* 进程已退出 */ }
    }, KILL_GRACE_MS);
    await entry.exited;
    clearTimeout(timer);
  };

  const open = async (chatId: string, requestedCwd: string, cols = 100, rows = 28): Promise<LocalTerminalInfo> => {
    const id = `local-${crypto.randomUUID()}`;
    const cwd = resolveAllowedCwd(chatId, requestedCwd) || os.homedir();
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (nativesDir) env.PI_NATIVES_DIR = nativesDir;

    const child = spawn(workerExecutable, ['--local-pty'], {
      cwd,
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    child.stdin.on('error', () => child.stdin.destroy());

    const done = Promise.withResolvers<void>();
    const opened = Promise.withResolvers<LocalTerminalInfo>();
    const entry: ManagedLocalPty = { id, chatId, child, exited: done.promise, closing: false };
    terminals.set(id, entry);

    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    let openSettled = false;
    const settleOpen = (info: LocalTerminalInfo) => {
      if (openSettled) return;
      openSettled = true;
      entry.info = info;
      opened.resolve(info);
    };
    const rejectOpen = (message: string) => {
      if (openSettled) return;
      openSettled = true;
      opened.reject(new Error(message));
    };

    const timer = setTimeout(() => {
      rejectOpen('启动本机终端超时');
      void stopEntry(entry);
    }, OPEN_TIMEOUT_MS);

    lines.on('line', (raw) => {
      const trimmed = raw.trim();
      if (!trimmed) return;
      let frame: Record<string, unknown>;
      try {
        frame = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        return;
      }
      if (frame.type === 'ready') {
        try {
          child.stdin.write(`${JSON.stringify({ op: 'open', cwd, cols, rows })}\n`);
        } catch {
          rejectOpen('无法向本机终端进程写入初始化参数');
        }
      } else if (frame.type === 'opened') {
        clearTimeout(timer);
        const info: LocalTerminalInfo = {
          id,
          chatId,
          shell: typeof frame.shell === 'string' && frame.shell ? frame.shell : 'shell',
          cwd: typeof frame.cwd === 'string' && frame.cwd ? frame.cwd : cwd,
          pid: typeof frame.pid === 'number' ? frame.pid : (child.pid ?? 0),
          status: 'running',
        };
        settleOpen(info);
      } else if (frame.type === 'data' && typeof frame.chunk === 'string') {
        emit({ type: 'data', id, chatId, chunk: frame.chunk });
      } else if (frame.type === 'exit') {
        const exitCode = typeof frame.exitCode === 'number' ? frame.exitCode : undefined;
        const cancelled = frame.cancelled === true;
        if (entry.info) {
          entry.info = { ...entry.info, status: 'exited', exitCode };
        }
        if (!entry.closing) emit({ type: 'exit', id, chatId, exitCode, cancelled });
      } else if (frame.type === 'error' && typeof frame.message === 'string') {
        clearTimeout(timer);
        rejectOpen(frame.message);
        if (!entry.closing) emit({ type: 'error', id, chatId, message: frame.message });
      }
    });

    child.once('error', (err) => {
      clearTimeout(timer);
      terminals.delete(id);
      rejectOpen(err.message || '启动本机终端失败');
      done.resolve();
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      lines.close();
      terminals.delete(id);
      if (!openSettled) rejectOpen('本机终端在完成启动前意外退出');
      else if (!entry.closing && entry.info?.status === 'running') {
        entry.info = { ...entry.info, status: 'exited', exitCode: code ?? undefined };
        emit({ type: 'exit', id, chatId, exitCode: code ?? undefined });
      }
      done.resolve();
    });

    return opened.promise;
  };

  const write = async (id: string, data: string): Promise<boolean> => {
    const entry = terminals.get(id);
    if (!entry || entry.closing || entry.child.stdin.destroyed) return false;
    try {
      entry.child.stdin.write(`${JSON.stringify({ op: 'write', data })}\n`);
      return true;
    } catch {
      return false;
    }
  };

  const resize = async (id: string, cols: number, rows: number): Promise<boolean> => {
    const entry = terminals.get(id);
    if (!entry || entry.closing || entry.child.stdin.destroyed) return false;
    if (!Number.isFinite(cols) || !Number.isFinite(rows) || cols < 2 || rows < 2) return false;
    try {
      entry.child.stdin.write(`${JSON.stringify({ op: 'resize', cols: Math.floor(cols), rows: Math.floor(rows) })}\n`);
      return true;
    } catch {
      return false;
    }
  };

  const close = async (id: string): Promise<boolean> => {
    const entry = terminals.get(id);
    if (!entry) return false;
    await stopEntry(entry);
    return true;
  };

  const closeChat = async (chatId: string): Promise<void> => {
    const matches = [...terminals.values()].filter((entry) => entry.chatId === chatId);
    await Promise.all(matches.map((entry) => stopEntry(entry)));
  };

  const dispose = async (): Promise<void> => {
    const all = [...terminals.values()];
    await Promise.all(all.map((entry) => stopEntry(entry)));
  };

  return {
    actions: { open, write, resize, close, closeChat },
    dispose,
  };
}
