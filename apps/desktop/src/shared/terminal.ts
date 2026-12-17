/** 零内核本机多标签终端的共享 IPC 契约（M3-S3）。 */

/** 单个活跃本机终端的元数据快照。 */
export interface LocalTerminalInfo {
  /** 本机终端唯一标识。 */ id: string;
  /** 归属会话标识（按会话隔离）。 */ chatId: string;
  /** 当前启动的本机 Shell 名称（如 zsh / bash / powershell）。 */ shell: string;
  /** 启动工作目录绝对路径。 */ cwd: string;
  /** 底层 Shell 进程号（用于资源监控与退出清理校验）。 */ pid: number;
  /** 当前运行状态。 */ status: 'running' | 'exited';
  /** 已退出时的退出码。 */ exitCode?: number;
}

/** 主进程推送至渲染层的本机终端实时事件。 */
export type LocalTerminalEvent =
  | {
    /** 输出增量事件。 */ type: 'data';
    /** 本机终端标识。 */ id: string;
    /** 归属会话标识。 */ chatId: string;
    /** UTF-8 终端输出片段（含 ANSI 转义序列）。 */ chunk: string;
  }
  | {
    /** 进程退出事件。 */ type: 'exit';
    /** 本机终端标识。 */ id: string;
    /** 归属会话标识。 */ chatId: string;
    /** 进程退出码。 */ exitCode?: number;
    /** 是否由主动终止引起。 */ cancelled?: boolean;
  }
  | {
    /** 运行异常事件。 */ type: 'error';
    /** 本机终端标识。 */ id: string;
    /** 归属会话标识。 */ chatId: string;
    /** 可读中文错误说明。 */ message: string;
  };

/** 暴露给渲染层的本机自用终端接口（0 Worker、0 SDK 补丁）。 */
export interface LocalTerminalApi {
  /** 为指定会话新建一个独立本机终端标签。 */
  open(chatId: string, cwd: string, cols?: number, rows?: number): Promise<LocalTerminalInfo>;
  /** 向指定本机终端写入用户输入。 */
  write(id: string, data: string): Promise<boolean>;
  /** 调整指定本机终端行列尺寸。 */
  resize(id: string, cols: number, rows: number): Promise<boolean>;
  /** 关闭指定本机终端并立即清理其进程树。 */
  close(id: string): Promise<boolean>;
  /** 关闭指定会话名下的全部本机终端。 */
  closeChat(chatId: string): Promise<void>;
  /** 订阅本机终端输出与退出事件。 */
  onEvent(cb: (event: LocalTerminalEvent) => void): () => void;
}
