/** 只负责驱动锁版 CLI 的真实 ConPTY 界面；不写入消息、代理会话或模型响应。 */
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { PtySession } from '@oh-my-pi/pi-natives';
import { probeDaemon } from '@oh-my-pi/pi-coding-agent/daemon/client';
import { sdkVersion, until } from './magic-runtime.mjs';

const require = createRequire(import.meta.url);
const { Terminal } = createRequire(fileURLToPath(new URL('../../../../../apps/desktop/package.json', import.meta.url)))('@xterm/headless');
const root = dirname(process.cwd());
if (Bun.version !== '1.4.5' || !/^d:[/\\]tmp[/\\]omp-s2-desktop-live-[\w-]{6}$/i.test(root) ||
    resolve(process.env.PI_CODING_AGENT_DIR) !== join(root, 'agent')) throw Error('需要隔离配置');
const { model, provider, tools, level, body, answer, worker } = await Bun.stdin.json();
const pkg = require.resolve('@oh-my-pi/pi-coding-agent/package.json');
const meta = await Bun.file(pkg).json();
const cli = join(dirname(pkg), meta.bin.omp);
const command = [process.execPath, '--no-env-file', cli];
const version = Bun.spawnSync([...command, '--version'], { stdin: 'ignore', stderr: 'pipe' });
if (version.exitCode !== 0 || meta.version !== sdkVersion || !version.stdout.toString().includes(`/${sdkVersion}`)) {
  throw Error('终端版本不匹配');
}
const report = { version: meta.version, mode: 'ConPTY', rendered: false, answered: false, closed: false };
const screen = new Terminal({ cols: 184, rows: 44, allowProposedApi: true, scrollback: 120 });
const tty = new PtySession();
const args = [...command.slice(1), '--provider', provider, '--model', model, '--thinking', level,
  '--no-tools', '--tools', tools.join(','), '--no-session', body];
const signatures = await Bun.file(join(root, 'agent', '.s2-signatures.json')).json();
let tail = '', printed = false;
const matches = () => {
  const active = screen.buffer.active;
  const lines = Array.from({ length: active.length }, (_, i) => active.getLine(i)?.translateToString(true) ?? '');
  const visible = lines.join('\n');
  report.rendered ||= visible.includes(body.split('\n', 1)[0]);
  report.answered ||= visible.includes(answer);
  if (signatures.some(entry => visible.includes(entry.signature))) report.leaked = true;
  // 必须是模型重新组合出的标记，单纯回显输入不足以关掉终端。安全询问不自动回答。
  if (report.answered && !printed) {
    printed = true;
    const barrier = Bun.file(join(root, 'runtime', 'tui-settled'));
    const ready = setInterval(async () => {
      if (await barrier.exists()) {
        clearInterval(ready);
        tty.write('/quit\r');
      }
    }, 100);
    ready.unref();
  }
};
// CLI 自启的分离子进程可能比 ConPTY 晚退出；只认本次创建且已握手的 PID，等真实退出后才允许回收目录。
process.env.OMP_DAEMON_DIR = join(root, 'runtime', 'terminal');
const daemon = Bun.spawn([worker, '__omp_worker_daemon'], {
  env: process.env, cwd: root, stdin: 'ignore', stderr: 'ignore', stdout: 'ignore',
});
let client;
try {
  client = await until(() => probeDaemon(), '未连接到终端专属守护进程');
  if (client.welcome.daemon.pid !== daemon.pid) throw Error('守护实例不符合本次运行');
  const child = tty.startArgv({ application: command[0], args, cwd: process.cwd(), env: process.env,
    cols: screen.cols, rows: screen.rows, timeoutMs: 80000 }, (_error, chunk) => {
    if (!chunk) return;
    tail = (tail + chunk).slice(-24000);
    screen.write(chunk, matches);
  });
  const outcome = await child;
  report.exit = outcome.exitCode;
  report.closed = !outcome.cancelled && outcome.exitCode === 0;
  if (!report.answered) {
    const text = stripVTControlCharacters(tail);
    report.reason = /not found|unavailable tool|unknown tool/i.test(text) ? '工具或模型不可用' :
      /approval|allow this|safety checks|trust/i.test(text) ? '需要人工确认' : '未取得终端答复';
  }
} finally {
  screen.dispose();
  try {
    if (client?.welcome.daemon.pid === daemon.pid) {
      await client.request({ op: 'shutdown' }, AbortSignal.timeout(5000));
      report.daemonExited = await Promise.race([daemon.exited, Bun.sleep(5000).then(() => null)]) === 0;
    }
  } finally {
    client?.close();
    if (daemon.exitCode === null) daemon.kill();
    await daemon.exited;
    console.log(JSON.stringify(report));
  }
}
