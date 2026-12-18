/** 一条限时串行管道服务当前项目的连续输入，不启动会话 Worker。 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { PastedData } from '../shared/input';

export interface ClipboardImage {
  /** 原生位图内容类型。 */ type: 'image';
  /** 不带参数的 MIME 类型。 */ mimeType: string;
  /** 原始栅格字节的 Base64 表示。 */ data: string;
}

export type ClipboardCopyPart = {
  /** 以 OMP 图片实体携带字节。 */ kind: 'image';
  /** 经授权的位图。 */ image: ClipboardImage;
  /** 正文中原始 UTF-16 位置；旧附件不带位置。 */ offset?: number;
} | {
  /** 原生只能复原引用文本的附件。 */ kind: 'reference';
  /** 已获授权的路径文本。 */ path: string;
} | {
  /** OMP 折叠粘贴实体。 */ kind: 'paste';
  /** 待复制的文本。 */ text: string;
  /** 已使用 XML 包裹。 */ wrapped?: boolean;
};

export type ClipboardTextSource = Pick<PastedData, 'text' | 'html' | 'rich'>;

export interface ClipboardDecoded {
  /** 已脱敏的编辑文本。 */ text: string;
  /** 从剪贴内容本身恢复的位图。 */ images: ClipboardImage[];
  /** 与位图逐一对应的正文 UTF-16 偏移。 */ imageOffsets?: number[];
  /** 检测到疑似秘密。 */ sensitive: boolean;
  /** 原生大段粘贴设置。 */ threshold?: number;
}

export interface ClipboardEncoded {
  /** 普通文本。 */ text: string;
  /** OMP 内嵌图片与标记的 HTML。 */ html: string;
  /** 原生 OMP MIME 的 JSON 负载。 */ richtextJson: string;
}

export interface ClipboardCodec {
  /** 解析外部剪贴格式并脱敏。 */ decode(cwd: string, source: ClipboardTextSource): Promise<ClipboardDecoded>;
  /** 生成原生 OMP 格式。 */ encode(cwd: string, text: string, attachments: ClipboardCopyPart[]): Promise<ClipboardEncoded>;
}

interface Channel {
  /** 子进程实际限定的工作区。 */ cwd: string;
  /** 与当前一项请求解绑并结束子进程。 */ stop(): void;
  /** 送出一帧并等待其下一帧回复。 */ exchange(request: object): Promise<unknown>;
}

function start(executable: string, agentDir: string, cwd: string): Channel {
  const child = spawn(executable, ['--input-clipboard', agentDir], { cwd, windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'] });
  const lines = createInterface({ input: child.stdout, terminal: false, crlfDelay: Infinity });
  let pending: ReturnType<typeof Promise.withResolvers<unknown>> | undefined;
  let closed = false;
  const stop = () => {
    if (closed) return;
    closed = true;
    lines.close();
    child.kill();
    pending?.reject(new Error('无法处理剪贴板内容。'));
  };
  child.on('error', stop);
  child.stdin.on('error', stop);
  lines.on('close', stop);
  lines.on('line', line => {
    if (!pending) return stop();
    try {
      const reply = JSON.parse(line);
      if (reply.ok === true) pending.resolve(reply.result);
      else pending.reject(new Error('无法处理剪贴板内容。'));
    } catch { stop(); }
  });
  return {
    cwd, stop,
    async exchange(request) {
      if (closed) throw new Error('无法处理剪贴板内容。');
      pending = Promise.withResolvers<unknown>();
      const deadline = setTimeout(stop, 15_000);
      try {
        child.stdin.write(`${JSON.stringify(request)}\n`);
        return await pending.promise;
      } finally {
        clearTimeout(deadline);
        pending = undefined;
      }
    },
  };
}

/** 延迟创建隔离进程；工作区变化时退役旧管道，普通连续粘贴不重复冷启动。 */
export function createClipboardWorker(executable: string, agentDir: string): ClipboardCodec & {
  /** 关闭管道并拒绝后续请求。 */ dispose(): void;
} {
  let channel: Channel | undefined;
  let tail = Promise.resolve();
  let disposed = false;
  function submit<T>(cwd: string, request: object): Promise<T> {
    const response = tail.then(async () => {
      if (disposed) throw new Error('输入已关闭。');
      if (!channel || channel.cwd !== cwd) {
        channel?.stop();
        channel = start(executable, agentDir, cwd);
      }
      try {
        return await channel.exchange(request) as T;
      } catch (error) {
        channel.stop();
        channel = undefined;
        throw error;
      }
    });
    tail = response.then(() => {}, () => {});
    return response;
  }
  return {
    decode: (cwd, source) => submit<ClipboardDecoded>(cwd, { type: 'decode', ...source }),
    encode: (cwd, text, attachments) => submit<ClipboardEncoded>(cwd, { type: 'encode', text, attachments }),
    dispose() {
      disposed = true;
      channel?.stop();
    },
  };
}
