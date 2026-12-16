/** 工作树 CLI 使用单独的输入管道。只有原生设置要求清源时才询问，绝不默认同意。 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { dialog, type BrowserWindow } from 'electron';
import type { WorktreeRequest, WorktreeResult } from '@omp-bot/protocol';

/** 只向已绑定的主窗口确认；失败或关闭窗口都按保留来源处理。 */
async function confirmCleanup(win: BrowserWindow, cwd: string) {
  if (win.isDestroyed()) return false;
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning', title: '清理原目录', message: '是否按工作树设置清理原目录？',
    detail: `新工作树已创建。清理将重置原目录的未提交改动并移除未跟踪文件，此操作无法撤销。\n\n${cwd}`,
    buttons: ['保留原目录', '清理原目录'], defaultId: 0, cancelId: 0, noLink: true,
  });
  return response === 1;
}

/** 不接收页面拼出的命令行，错误只返回已转译的协议内容。 */
export async function runWorktree(win: BrowserWindow, executable: string, agentDir: string, cwd: string,
  request: WorktreeRequest): Promise<WorktreeResult> {
  const child = spawn(executable, ['--worktree', agentDir], {
    windowsHide: true, cwd, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const { promise: ended, resolve } = Promise.withResolvers<number | null>();
  child.once('error', () => resolve(null));
  child.once('close', resolve);
  // 子进程异常退出时由 close 统一报告，不让输入管道的 EPIPE 终止主进程。
  child.stdin.on('error', () => child.stdin.destroy());
  child.stdin.write(`${JSON.stringify(request)}\n`);
  let reply: { result?: WorktreeResult; error?: string } | undefined;
  try {
    for await (const line of lines) {
      const frame = JSON.parse(line);
      if (frame.confirm === true) {
        const approved = await confirmCleanup(win, cwd).catch(() => false);
        child.stdin.write(`${approved}\n`);
      } else {
        reply = frame;
        break;
      }
    }
  } catch {
    throw new Error('工作树内核返回无效，请检查仓库状态');
  } finally {
    child.stdin.end();
  }
  const code = await ended;
  if (reply?.error) throw new Error(reply.error);
  if (code !== 0 || !reply?.result) throw new Error('工作树内核未能完成操作，请检查仓库状态');
  return reply.result;
}
