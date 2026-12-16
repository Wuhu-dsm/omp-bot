/** Git 只读校验使用工作目录自身的引用、索引与对象库，不接受外部仓库重定向。 */
const gitScope = [
  'GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_NAMESPACE', 'GIT_PREFIX',
  'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_REPLACE_REF_BASE', 'GIT_CONFIG',
];

/** 一次性子进程的后续 Git 校验与 SDK 钩子都应在其指定的目录内运行。 */
export function restrictWorktreeGitScope(): void {
  for (const key of gitScope) delete process.env[key];
}

/** 读取 Git 校验输出；不把外部命令诊断带入桌面协议。 */
export async function readWorktreeGit(cwd: string, ...args: string[]): Promise<string | undefined> {
  const command = Bun.spawn(['git', '--no-optional-locks', '-c', 'core.fsmonitor=false', ...args],
    { cwd, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore' });
  const [bytes, exitCode] = await Promise.all([new Response(command.stdout).arrayBuffer(), command.exited]);
  if (exitCode === 0) return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}
