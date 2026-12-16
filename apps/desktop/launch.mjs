/** 从仓库或指定工作区启动本地桌面，不改变 SDK 的全局目录。 */
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { desktopExecutable } from './runtime.mjs';

const child = spawn(desktopExecutable, [import.meta.dirname], {
  cwd: resolve(process.argv[2] || process.cwd()), stdio: 'inherit',
});
child.on('exit', code => { process.exitCode = code ?? 1; });
