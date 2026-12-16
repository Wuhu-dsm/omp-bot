/** 冷态输入子进程复用原生编解码，不启动会话、访问系统剪贴板或传出秘密原值。 */
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Settings } from '@oh-my-pi/pi-coding-agent/config/settings';
import { cfgPasteLargeMenuThreshold } from '@oh-my-pi/pi-coding-agent/modes/settings';
import { decodeInputClipboard, encodeInputClipboard, type ClipboardCopyPart, type ClipboardTextSource } from './input-clipboard.ts';

type ClipboardRequest = (ClipboardTextSource & {
  /** 从不可信系统表示转换为桌面输入。 */ type: 'decode';
}) | {
  /** 将桌面编辑内容转换为系统表示。 */ type: 'encode';
  /** 待复制正文。 */ text: string;
  /** 经主进程授权解析的附件。 */ attachments: ClipboardCopyPart[];
};

/** 通过匿名标准管道处理当前工作区的一系列粘贴和复制。 */
export async function runInputClipboardCli(): Promise<void> {
  const agentDir = resolve(process.argv[3]!);
  const cwd = process.cwd();
  const lines = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
  for await (const line of lines) {
    let reply: string;
    try {
      const request = JSON.parse(line) as ClipboardRequest;
      if (request.type === 'decode') {
        const result = decodeInputClipboard(request);
        const threshold = result.text.includes('\n')
          ? cfgPasteLargeMenuThreshold.get(await Settings.loadReadOnly({ cwd, agentDir })) : undefined;
        reply = JSON.stringify({ ok: true, result: { ...result, threshold } });
      } else if (request.type === 'encode') {
        reply = JSON.stringify({ ok: true, result: encodeInputClipboard(request.text, request.attachments) });
      } else reply = '{"ok":false}';
    } catch {
      // 剪贴内容只存在于管道帧，不进入错误对象或诊断日志。
      reply = '{"ok":false}';
    }
    const written = Promise.withResolvers<void>();
    process.stdout.write(`${reply}\n`, error => error ? written.reject(error) : written.resolve());
    await written.promise;
  }
}
