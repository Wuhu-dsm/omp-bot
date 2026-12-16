/** 私有暂存的生命周期涵盖 Worker 准备轮次，而不是仅覆盖当前草稿。 */
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { openPinned, verifyPath, type PinnedPath } from './paths';

/** 所有临时文件在本窗口随机目录内，只有本机主进程掌握真实路径。 */
export class InputStaging {
  private root?: Promise<string>;
  private readonly pending = new Set<Promise<string>>();
  private cleanup?: Promise<void>;

  constructor(private readonly parent = tmpdir()) {}

  private write(extension: string, run: (path: string) => Promise<void>): Promise<string> {
    if (this.cleanup) throw new Error('窗口已关闭，不能添加附件');
    this.root ??= realpath(this.parent).then(path => mkdtemp(join(path, 'omp-input-')));
    const pending = this.root.then(async root => {
      const suffix = /^\.[a-z0-9]{1,12}$/.test(extension) ? extension : '.bin';
      const path = join(root, `${randomUUID()}${suffix}`);
      try {
        await run(path);
        return path;
      } catch (error) {
        await rm(path, { force: true });
        throw error;
      }
    }).finally(() => this.pending.delete(pending));
    this.pending.add(pending);
    return pending;
  }

  /** 内联粘贴的字节不能作为本地路径解析。 */
  async add(extension: string, bytes: Buffer): Promise<string> {
    try { return await this.write(extension, path => writeFile(path, bytes, { flag: 'wx', mode: 0o600 })); }
    catch { throw new Error('无法暂存粘贴附件'); }
  }

  /** 原文件用已验证的句柄流式复制，避免 Worker 随后打开被换掉的路径。 */
  async snapshot(pin: PinnedPath): Promise<string> {
    const handle = await openPinned(pin);
    try {
      return await this.write(extname(pin.path).toLowerCase(), async path => {
        await pipeline(handle.createReadStream({ autoClose: false, end: Number(pin.info.size) - 1 }),
          createWriteStream(path, { flags: 'wx', mode: 0o600 }))
          .catch(() => { throw new Error('无法暂存媒体附件'); });
        await verifyPath(pin);
      });
    } finally { await handle.close(); }
  }

  /** 等待已经开始的暂存结束，再回收窗口临时文件。 */
  dispose(): Promise<void> {
    this.cleanup ??= (async () => {
      await Promise.allSettled(this.pending);
      const root = await this.root?.catch(() => undefined);
      if (root) await rm(root, { recursive: true, force: true });
    })();
    return this.cleanup;
  }
}