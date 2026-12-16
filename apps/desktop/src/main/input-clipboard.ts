/** 仅在用户复制或可信粘贴的调用边界访问 Electron 系统剪贴板。 */
import { clipboard, ClipboardItem } from 'electron';
import { createClipboardActions, type ClipboardActions, type ClipboardAssetAccess } from './input-clipboard-actions';
import { createClipboardWorker, type ClipboardTextSource } from './input-clipboard-worker';

const mime = 'application/x-omp-richtext';
const nativeFormat = process.platform === 'darwin' ? 'sh.omp.richtext' : mime;
const osMime = `electron application/osclipboard;format="${nativeFormat}"` as const;
const richMimes = [osMime, mime, `web ${mime}`] as const;
const plainMime = 'text/plain';
const htmlMime = 'text/html';

interface ClipboardOptions extends ClipboardAssetAccess {
  /** 已安装且版本配套的 Worker 二进制。 */ workerExecutable: string;
  /** 本桌面 Agent 配置目录，只为读取原生粘贴阈值。 */ agentDir: string;
}

async function readRich(source: ClipboardTextSource): Promise<string | undefined> {
  try {
    if (!(await Promise.all(richMimes.map(type => clipboard.has(type)))).some(Boolean)) return;
    for (const item of await clipboard.read()) {
      const type = richMimes.find(candidate => item.types.includes(candidate));
      if (!type) continue;
      // 宿主异步读取时，先用事件已有的表示确认系统剪贴板未切换。
      const sampleType = source.text ? plainMime : source.html ? htmlMime : undefined;
      if (sampleType) {
        if (!item.types.includes(sampleType)) continue;
        const eventSample = sampleType === plainMime ? source.text! : source.html!;
        const systemSample = await item.getType(sampleType);
        if (systemSample.size > 64 * 1024 * 1024 ||
          (await systemSample.text()).replace(/\r\n?/g, '\n') !== eventSample.replace(/\r\n?/g, '\n')) continue;
      }
      const blob = await item.getType(type);
      if (blob.size > 64 * 1024 * 1024) throw new Error('富文本过大。');
      return (await blob.text()).replace(/\0+$/, '');
    }
  } catch {
    throw new Error('无法读取系统剪贴板中的 OMP 富文本。');
  }
}

/** 将隔离的 Worker 与真正的单次系统剪贴板事务接到桌面附件服务。 */
export function createInputClipboard(options: ClipboardOptions): ClipboardActions & {
  /** 窗口结束时释放其冷态剪贴编解码进程。 */ dispose(): void;
} {
  const codec = createClipboardWorker(options.workerExecutable, options.agentDir);
  const actions = createClipboardActions({ ...options, codec, readRich,
    async writeText(text) {
      try { await clipboard.writeText(text); }
      catch { throw new Error('无法复制到系统剪贴板。'); }
    },
    async writeRich(data) {
      try {
        // 只提交一次，不能在写自定义格式时覆盖已经写好的文本与 HTML。
        await clipboard.write([new ClipboardItem({
          [plainMime]: data.text, [htmlMime]: data.html, [osMime]: new Blob([data.richtextJson]),
        })]);
      } catch { throw new Error('无法复制到系统剪贴板。'); }
    },
  });
  return { ...actions, dispose: codec.dispose };
}
