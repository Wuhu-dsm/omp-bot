/** 外部 stdout 见证：由真实 Bash/服务启动，随机标记不进工具调用参数。 */
import { appendFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { bun } from './verify-s15-jobs-fixture.mjs';
import { until } from './verify-s15-jobs-runtime.mjs';

const quote = value => `'${value.replaceAll('\\', '/').replaceAll("'", "'\\''")}'`;

/** 在 D 的进程残留检查中登记夹具；每个输出阶段由独立文件闸门触发。 */
export function notificationFixture(runtime, label, { service = false, exitCode = 0 } = {}) {
  const prefix = join(runtime.root, label);
  const marker = `MATCH_${crypto.randomUUID().replaceAll('-', '')}`;
  let sequence = 0;
  const fixture = {
    label, marker,
    command: [bun, '--no-env-file', import.meta.path, '--child', prefix, service ? 'service' : 'bash', String(exitCode)].map(quote).join(' '),
    async launches() {
      const file = Bun.file(`${prefix}.starts`);
      return (await file.exists()) ? (await file.text()).trim().split('\n').map(Number) : [];
    },
    async state() {
      const file = Bun.file(`${prefix}.state`);
      return (await file.exists()) ? JSON.parse((await file.text()) || 'null') : null;
    },
    async emit(lines, { exit = false, newline = true } = {}) {
      const path = `${prefix}.${++sequence}`;
      await Bun.write(`${path}.tmp`, JSON.stringify({ lines, exit, newline }));
      await rename(`${path}.tmp`, path);
      await until(`输出阶段 ${sequence} 未写入真实 stdout`, () => Bun.file(`${path}.ack`).exists());
    },
  };
  runtime.fixtures.push(fixture);
  return fixture;
}

async function child(prefix, service, exitCode) {
  // 只公开临时回环端口；与 stdout 匹配随机数无关。
  const http = service ? Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('notify-probe') }) : null;
  await appendFile(`${prefix}.starts`, `${process.pid}\n`);
  await Bun.write(`${prefix}.state.tmp`, JSON.stringify({ pid: process.pid, port: http?.port }));
  await rename(`${prefix}.state.tmp`, `${prefix}.state`);
  if (http) console.log('S15_NOTIFY_READY');
  const deadline = Date.now() + 90_000;
  for (let n = 1; Date.now() < deadline; n++) {
    const path = `${prefix}.${n}`;
    while (!await Bun.file(path).exists() && Date.now() < deadline) await Bun.sleep(30);
    if (Date.now() >= deadline) break;
    const { lines, exit, newline } = await Bun.file(path).json();
    if (lines.length) await new Promise((resolve, reject) => {
      process.stdout.write(lines.join('\n') + (newline ? '\n' : ''), error => error ? reject(error) : resolve());
    });
    await Bun.write(`${path}.ack`, '1');
    if (exit) {
      http?.stop(true);
      process.exit(exitCode);
    }
  }
  process.exit(99);
}

if (process.argv[2] === '--child') {
  await child(process.argv[3], process.argv[4] === 'service', Number(process.argv[5]));
}
