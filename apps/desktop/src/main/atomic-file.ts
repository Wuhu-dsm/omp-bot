/** 同步原子写盘，针对 Windows 杀毒或索引器短暂占锁做有界重命名重试。 */
import { renameSync, unlinkSync, writeFileSync } from 'node:fs';

const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const MAX_RENAME_ATTEMPTS = 5;
const pauseBuffer = new Int32Array(new SharedArrayBuffer(4));

function pauseMs(ms: number): void {
  try {
    Atomics.wait(pauseBuffer, 0, 0, ms);
  } catch {
    // 非共享内存环境直接回退为空等待
  }
}

/** 先写入 `${target}.tmp` 再原子替换目标文件；失败时保留原有目标文件不变。 */
export function atomicWriteFileSync(target: string, content: string, mode = 0o600): void {
  const temp = `${target}.tmp`;
  writeFileSync(temp, content, { mode });
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_RENAME_ATTEMPTS; attempt += 1) {
    try {
      renameSync(temp, target);
      return;
    } catch (error) {
      lastError = error;
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || !code || !RETRY_CODES.has(code) || attempt === MAX_RENAME_ATTEMPTS) {
        break;
      }
      pauseMs(15 * attempt);
    }
  }
  try { unlinkSync(temp); } catch { /* 清理临时文件失败不掩盖主错误 */ }
  throw lastError;
}
