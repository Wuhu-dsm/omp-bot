/** 旧轮派生回归的外部进程：以文件闸门分开通知与退出，不加载宿主或 SDK。 */
import { appendFile } from 'node:fs/promises';

const root = process.argv[2];
const marker = await Bun.file(`${root}.input`).json();
await appendFile(`${root}.starts`, `${process.pid}\n`);
await Bun.write(`${root}.ready`, JSON.stringify({ pid: process.pid }));
for (const stage of ['notify', 'result']) {
  const gate = Bun.file(`${root}.${stage}`);
  const deadline = performance.now() + 30_000;
  while (!await gate.exists() && performance.now() < deadline) await Bun.sleep(30);
  if (!await gate.exists()) process.exit(99);
  await new Promise((done, reject) => process.stdout.write(`${marker[stage]}\n`, error => error ? reject(error) : done()));
  await Bun.write(`${root}.${stage}.written`, '1');
}
process.exit(23);
