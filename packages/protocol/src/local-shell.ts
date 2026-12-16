/** 手动本地 Bash 的实时与冷读契约；不是模型工具调用。 */

/** 显式选择结果是否加入下轮模型上下文。 */
export type LocalShellMode = "context" | "private";

/** 使用 SDK 会话管理器写入的脱敏展示快照，不进入模型消息。 */
export const DESKTOP_LOCAL_SHELL = "omp-bot.local-shell.v1";

/** 一次真实本地 Bash 的展示事实。输出增量以同一 ID 的累计快照替换。 */
export interface LocalShellFact {
  /** 同一运行的稳定标识；实时和冷读一致。 */
  id: string;
  /** 本机结果是否发给模型。 */
  mode: LocalShellMode;
  /** 实际启动的会话工作目录。 */
  cwd: string;
  /** 除去本地前缀的脱敏命令。 */
  command: string;
  /** 桌面提交时间（毫秒）。 */
  started: number;
  /** SDK 运行状态；非零退出不等同于用户停止。 */
  status: "running" | "succeeded" | "failed" | "stopped";
  /** 脱敏后的累计可见输出。 */
  output: string;
  /** SDK 操作结束时间（毫秒）；运行中省略。 */
  ended?: number;
  /** SDK 实际传回的退出码；没有退出码时省略。 */
  exitCode?: number;
  /** SDK 或桌面展示切去了部分输出。 */
  truncated?: true;
}
