/** 独立进程探针：由真实 Bash 或命名服务启动，使用独立文件闸门，无需借用模型维持作业。 */
import { appendFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const shellPath = value => process.platform === 'win32' ? value.replaceAll('\\', '/') : value;
const bunPath = process.versions.bun ? process.execPath : process.env.OMP_S15_BUN;
if (!bunPath) throw new Error('请用验收入口 desktop.mjs 传入编译时的 Bun 路径');
/** 真实夹具使用的 Bun 可执行路径。 */
export const bun = shellPath(bunPath);
const entry = fileURLToPath(import.meta.url);

/** Windows Bash 接收正斜杠；POSIX 路径的反斜杠按原字符保留。 */
export const shellQuote = value => `'${shellPath(value).replaceAll("'", "'\\''")}'`;

/** Shell 参数中不含输出标记，供应商看到的标记只能来自进程实际输出。 */
export async function makeFixture(root, label, options = {}) {
  const marker = `S15_${randomUUID().replaceAll('-', '')}`;
  const prefix = join(root, label);
  await Bun.write(`${prefix}.input`, JSON.stringify({ marker, ...options }));
  return {
    label,
    marker,
    command: [bun, '--no-env-file', entry, '--fixture', prefix].map(shellQuote).join(' '),
    signal: name => Bun.write(`${prefix}.${name}`, '1'),
    progress: () => Bun.file(`${prefix}.progress`).exists(),
    async launches() {
      if (!await Bun.file(`${prefix}.starts`).exists()) return [];
      return (await Bun.file(`${prefix}.starts`).text()).trim().split('\n').filter(Boolean).map(Number);
    },
    async state() {
      if (!await Bun.file(`${prefix}.state`).exists()) return null;
      return Bun.file(`${prefix}.state`).json();
    },
  };
}

/** 从宿主外验证 HTTP 响应中的实例标记，而不依赖 Worker 是否还活着。 */
export async function httpInstance(state, marker) {
  try {
    const response = await fetch(`http://127.0.0.1:${state.port}/`, { signal: AbortSignal.timeout(800) });
    return response.ok && await response.text() === marker;
  } catch (error) {
    if (['ConnectionRefused', 'ConnectionClosed', 'ECONNRESET', 'ECONNREFUSED', 'TimeoutError', 'AbortError'].includes(error.code ?? error.name)) return false;
    throw error;
  }
}

async function runFixture(prefix) {
  const { marker, service, exitCode = 0, silent, partial, lines = 0 } = await Bun.file(`${prefix}.input`).json();
  const server = service ? Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response(marker) }) : null;
  await appendFile(`${prefix}.starts`, `${process.pid}\n`);
  await Bun.write(`${prefix}.state`, JSON.stringify({ pid: process.pid, port: server?.port }));
  if (server) console.log('S15_HTTP_READY');
  if (partial) process.stdout.write(`${marker}_FIRST\n${marker}_INCOMPLETE`);
  if (lines) {
    const content = Array.from({ length: lines }, (_, index) => `${marker}_${index + 1}:${'q'.repeat(256)}`).join('\n');
    console.log(content);
    await Bun.write(`${prefix}.progress`, '1');
  }
  const until = performance.now() + 690_000;
  // 独立保险期限只用于清理，不满足通过条件；通过时必须由显式闸门结束。
  while (performance.now() < until && !await Bun.file(`${prefix}.release`).exists()) await Bun.sleep(35);
  if (!await Bun.file(`${prefix}.release`).exists()) process.exit(99);
  if (partial) console.log('_NOW_COMPLETE');
  if (!silent) console.log(marker);
  await Bun.write(`${prefix}.finished`, '1');
  server?.stop(true);
  process.exit(exitCode);
}

if (process.argv[2] === '--fixture') await runFixture(process.argv[3]);
