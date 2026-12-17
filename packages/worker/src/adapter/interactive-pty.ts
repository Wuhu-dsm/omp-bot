/** 桌面根会话专属的交互式 Bash PTY 运行器（不向子代理或非交互命令泄漏 PTY）。 */
import * as crypto from "node:crypto";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import {
  interactivePtyRunners,
  terminalEnv,
  type BashInteractiveOptions,
  type BashInteractiveResult,
} from "@oh-my-pi/pi-coding-agent/tools/bash-interactive";
import {
  resolveOutputMaxColumns,
  resolveOutputSinkArtifactMaxBytes,
  resolveOutputSinkHeadBytes,
} from "@oh-my-pi/pi-coding-agent/tools/output-meta";
import { type ArtifactAllocator, OutputSink } from "@oh-my-pi/pi-coding-agent/tools/streaming-output";

// 上游发布包 dist/types 未声明本仓极薄钩子导出；仅在此单一适配模块内补充类型。
declare module "@oh-my-pi/pi-coding-agent/tools/bash-interactive" {
  /** 交互式 Bash PTY 启动参数。 */
  interface BashInteractiveOptions {
    /** 关联的模型工具调用标识。 */ toolCallId?: string;
    /** 脱敏后的命令文本。 */ command: string;
    /** 启动程序路径。 */ application: string;
    /** 启动参数列表。 */ args: string[];
    /** 工作目录。 */ cwd: string;
    /** 超时毫秒数。 */ timeoutMs?: number;
    /** 中止信号。 */ signal?: AbortSignal;
    /** 环境变量映射。 */ env: Record<string, string>;
    /** 大输出落盘分配器。 */ allocateArtifact?: ArtifactAllocator;
    /** 输出脱敏函数。 */ sanitizeOutput?: (text: string) => string;
    /** 启动获得 PID 后的回调。 */ onStart?: (pid: number) => void;
  }
  /** 桌面根会话注册的交互式 PTY 运行器。 */
  type InteractivePtyRunner = (options: BashInteractiveOptions) => Promise<BashInteractiveResult>;
  /** 按真实会话对象绑定的交互式 PTY 运行器表。 */
  const interactivePtyRunners: WeakMap<object, InteractivePtyRunner>;
  /** 清除非交互环境变量守卫并补齐 TERM。 */
  function terminalEnv(exports: Record<string, string>): Record<string, string>;
}
import { appendImageLinks } from "@oh-my-pi/pi-coding-agent/utils/image-temp";
import { StreamNewlineNormalizer } from "@oh-my-pi/pi-coding-agent/utils/stream-newlines";
import { TerminalGraphicsDecoder } from "@oh-my-pi/pi-coding-agent/utils/terminal-graphics";
import { Process, PtySession } from "@oh-my-pi/pi-natives";
import type { EventBody } from "@omp-bot/protocol";

const DEFAULT_COLS = 100;
const DEFAULT_ROWS = 28;
const FLUSH_INTERVAL_MS = 16;
const MAX_BATCH_CHARS = 32 * 1024;
const MAX_PENDING_CHARS = 512 * 1024;

/** 单个活跃交互式 PTY 的运行控制记录。 */
interface ActivePty {
  /** 协议分配的唯一终端标识。 */ readonly id: string;
  /** 关联的模型工具调用标识。 */ readonly toolCallId?: string;
  /** 底层原生 PTY 句柄。 */ readonly pty: PtySession;
  /** 已捕获的进程 PID（用于跨平台进程树兜底回收）。 */ pid?: number;
  /** 当前尺寸。 */ cols: number;
  /** 当前行数。 */ rows: number;
  /** 启动前暂存的早期输入（onStart 就绪后立即补发）。 */ pendingInput: string[];
  /** 是否在启动前收到过尺寸更新。 */ pendingResize: boolean;
  /** 是否由用户在终端抽屉主动终止单条命令。 */ killedByUser: boolean;
  /** 强制刷新输出合批缓冲。 */ flush(): void;
}

/** 仅向桌面根会话注册交互式 PTY 运行器，并管理输入、缩放、单停与进程树清理。 */
export class InteractivePtyHost {
  private readonly active = new Map<string, ActivePty>();
  private disposed = false;

  public constructor(
    private readonly session: AgentSession,
    private readonly emit: (event: EventBody) => void,
  ) {
    interactivePtyRunners.set(session, (options) => this.run(options));
  }

  /** 当前正在运行的交互式 PTY 数量（用于阻断空闲休眠）。 */
  public get activeCount(): number {
    return this.active.size;
  }

  /** 向指定活跃 PTY 写入键盘输入或控制序列（启动前抵达的输入自动缓存在 onStart 后补发）。 */
  public write(terminalId: string, data: string): boolean {
    const entry = this.active.get(terminalId);
    if (!entry) return false;
    if (entry.pid === undefined) {
      entry.pendingInput.push(data);
      return true;
    }
    try {
      entry.pty.write(data);
      return true;
    } catch {
      return false;
    }
  }

  /** 调整指定活跃 PTY 的列数与行数（启动前抵达的缩放记录为目标尺寸并在 onStart 后同步）。 */
  public resize(terminalId: string, cols: number, rows: number): boolean {
    const entry = this.active.get(terminalId);
    if (!entry) return false;
    entry.cols = cols;
    entry.rows = rows;
    if (entry.pid === undefined) {
      entry.pendingResize = true;
      return true;
    }
    try {
      entry.pty.resize(cols, rows);
      return true;
    } catch {
      return false;
    }
  }

  /** 仅终止指定交互式命令（回传工具中止错误，不中断整轮对话）。 */
  public kill(terminalId: string): boolean {
    const entry = this.active.get(terminalId);
    if (!entry) return false;
    entry.killedByUser = true;
    terminatePty(entry);
    return true;
  }

  /** 中止本会话全部活跃交互式 PTY 并清理其进程树。 */
  public abortAll(): void {
    for (const entry of this.active.values()) {
      entry.killedByUser = true;
      terminatePty(entry);
    }
  }

  /** 注销根会话运行器并强制回收残留 PTY 进程树。 */
  public dispose(): void {
    this.disposed = true;
    interactivePtyRunners.delete(this.session);
    this.abortAll();
  }

  private async run(options: BashInteractiveOptions): Promise<BashInteractiveResult> {
    if (this.disposed) {
      return {
        exitCode: undefined,
        cancelled: true,
        timedOut: false,
        output: "",
        truncated: false,
        totalLines: 0,
        totalBytes: 0,
        outputLines: 0,
        outputBytes: 0,
      };
    }

    const terminalId = `pty-${crypto.randomUUID()}`;
    const settings = await Settings.init();
    const graphics = new TerminalGraphicsDecoder();
    const newlines = new StreamNewlineNormalizer();
    const sink = new OutputSink({
      allocateArtifact: options.allocateArtifact,
      sanitizeOutput: options.sanitizeOutput,
      headBytes: resolveOutputSinkHeadBytes(settings),
      artifactMaxBytes: resolveOutputSinkArtifactMaxBytes(settings),
      maxColumns: resolveOutputMaxColumns(settings),
    });

    const pty = new PtySession();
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
      this.emit({
        type: "terminal_data",
        terminalData: { terminalId, chunk },
      });
    };

    const entry: ActivePty = {
      id: terminalId,
      toolCallId: options.toolCallId,
      pty,
      cols: DEFAULT_COLS,
      rows: DEFAULT_ROWS,
      pendingInput: [],
      pendingResize: false,
      killedByUser: false,
      flush,
    };
    this.active.set(terminalId, entry);

    const onOuterAbort = () => terminatePty(entry);
    options.signal?.addEventListener("abort", onOuterAbort, { once: true });

    this.emit({
      type: "terminal_opened",
      terminalOpened: {
        terminalId,
        toolCallId: options.toolCallId,
        command: options.command,
        cwd: options.cwd,
        cols: entry.cols,
        rows: entry.rows,
        startedAt: Date.now(),
      },
    });

    let exitCode: number | undefined;
    let cancelled = false;
    let timedOut = false;

    try {
      const result = await pty.startArgv(
        {
          application: options.application,
          args: options.args,
          cwd: options.cwd,
          timeoutMs: options.timeoutMs,
          env: terminalEnv(options.env),
          signal: options.signal,
          cols: entry.cols,
          rows: entry.rows,
        },
        (error, chunk) => {
          if (error || !chunk) return;
          // 原始流优先送交图像与换行解码，同步脱敏合批推送前端 xterm.js。
          const clean = graphics.push(chunk);
          if (clean) sink.push(newlines.push(clean));
          const display = options.sanitizeOutput ? options.sanitizeOutput(chunk) : chunk;
          if (!display) return;
          buffer += display;
          if (buffer.length > MAX_PENDING_CHARS) {
            buffer = buffer.slice(buffer.length - MAX_PENDING_CHARS);
          }
          if (buffer.length >= MAX_BATCH_CHARS) {
            flush();
          } else if (!timer) {
            timer = setTimeout(flush, FLUSH_INTERVAL_MS);
          }
        },
        (error, pid) => {
          if (error || !Number.isInteger(pid) || pid <= 0) return;
          entry.pid = pid;
          options.onStart?.(pid);
          if (entry.killedByUser || options.signal?.aborted || this.disposed) {
            terminatePty(entry);
            return;
          }
          if (entry.pendingResize) {
            entry.pendingResize = false;
            try { entry.pty.resize(entry.cols, entry.rows); } catch { /* 忽略 */ }
          }
          if (entry.pendingInput.length) {
            const queued = entry.pendingInput.splice(0);
            for (const chunk of queued) {
              try { entry.pty.write(chunk); } catch { break; }
            }
          }
        },
      );
      exitCode = result.exitCode;
      cancelled = result.cancelled || entry.killedByUser || Boolean(options.signal?.aborted);
      timedOut = result.timedOut;
    } catch {
      cancelled = entry.killedByUser || Boolean(options.signal?.aborted) || this.disposed;
      exitCode = undefined;
    } finally {
      options.signal?.removeEventListener("abort", onOuterAbort);
      flush();
      if (entry.killedByUser || options.signal?.aborted || this.disposed) {
        terminatePty(entry);
      }
      this.active.delete(terminalId);
      this.emit({
        type: "terminal_closed",
        terminalClosed: {
          terminalId,
          toolCallId: options.toolCallId,
          exitCode,
          cancelled,
          timedOut,
        },
      });
    }

    try {
      const tail = graphics.finish();
      if (tail) sink.push(newlines.push(tail));
      const [summary, images] = await Promise.all([sink.dump(), graphics.images()]);
      const output = await appendImageLinks(summary.output, images);
      return {
        exitCode,
        cancelled,
        timedOut,
        ...summary,
        output,
        ...(images.length > 0 ? { images } : {}),
      };
    } finally {
      await sink.dispose();
    }
  }
}

/** 同步关闭 PTY 并使用原生进程树清理兜底（解决 Windows/macOS 孤儿进程盲区）。 */
function terminatePty(entry: ActivePty): void {
  try {
    entry.pty.kill();
  } catch {
    // 已退出时忽略
  }
  const pid = entry.pid ?? entry.pty.pid() ?? undefined;
  if (pid && pid > 0) {
    try {
      Process.fromPid(pid)?.killTree();
    } catch {
      // 进程已结束时忽略
    }
  }
}
