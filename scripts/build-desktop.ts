/** Electron 两个特权入口独立打包，渲染产物由 Vite 处理并检查分块体积。 */
import { join, relative } from 'node:path';
import { mkdir, readdir, stat } from 'node:fs/promises';

const cwd = join(import.meta.dir, '../apps/desktop');
await mkdir(join(cwd, 'dist'), { recursive: true });
for (const name of ['main', 'preload']) {
  const result = await Bun.build({
    entrypoints: [join(cwd, 'src', name, 'index.ts')],
    target: 'node', format: 'cjs', external: ['electron'],
    naming: `${name}.cjs`, outdir: join(cwd, 'dist'),
  });
  if (!result.success) throw new AggregateError(result.logs, `${name} 打包失败`);
}
const vite = Bun.spawn(['node', 'node_modules/vite/bin/vite.js', 'build'], { cwd, stdio: ['inherit', 'inherit', 'inherit'] });
const exitCode = await vite.exited;
if (exitCode !== 0) process.exit(exitCode);

const renderer = join(cwd, 'dist', 'renderer');
// 与 Vite 的默认告警一致，检查磁盘上压缩（minify）后的代码字节数，不计算 gzip。
const chunkLimit = 500_000;
const entries = await readdir(renderer, { recursive: true, withFileTypes: true });
const oversized: string[] = [];
let count = 0, total = 0, largest = 0;
for (const entry of entries) {
  if (!entry.isFile() || !/\.(?:[cm]?js)$/.test(entry.name)) continue;
  const path = join(entry.parentPath, entry.name);
  const { size } = await stat(path);
  count++;
  total += size;
  largest = Math.max(largest, size);
  if (size > chunkLimit) oversized.push(`${relative(renderer, path)}：${size} 字节`);
}
if (!count) throw new Error('桌面渲染构建未生成代码分块');
if (oversized.length) throw new Error(`桌面渲染代码分块超过 ${chunkLimit} 字节：\n${oversized.join('\n')}`);
console.log(`桌面渲染代码：${count} 个分块，共 ${total} 字节，最大 ${largest} 字节`);
