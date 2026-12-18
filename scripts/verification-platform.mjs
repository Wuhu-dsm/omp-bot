/** 仅供验收脚本使用；解析依赖位置不加载 SDK 或用户配置。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { accessSync, constants, lstatSync, realpathSync, statSync } from 'node:fs';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../packages/worker/package.json' with { type: 'json' };

const windows = process.platform === 'win32';
const repo = fileURLToPath(new URL('../', import.meta.url));
export const exeSuffix = windows ? '.exe' : '';
export const workerPath = join(repo, `dist/worker/omp-bot-worker${exeSuffix}`);
// 单文件探针的 import.meta.url 位于 Bun 虚拟文件系统内，不能向上查找仓库。
export const lockedOmpVersion = worker.dependencies['@oh-my-pi/pi-coding-agent'];
export const tempBase = realpathSync(tmpdir());
const key = path => windows ? path.toLowerCase() : path;

/** 仅比较实际文件身份；保留调用者传入的原路径。 */
export function samePath(a, b) {
  return key(realpathSync(a)) === key(realpathSync(b));
}

/** 清理和执行前要求根是指定父目录下新建的直接子目录，不能跟随末级链接。 */
export function assertScratch(root, prefix, parent = tempBase) {
  assert.ok(isAbsolute(root) && isAbsolute(parent), '隔离目录必须是绝对路径');
  const name = basename(root);
  assert.ok(name.startsWith(prefix) && /^[a-zA-Z0-9]{6}$/.test(name.slice(prefix.length)), '隔离目录名不符');
  assert.ok(lstatSync(root).isDirectory() && samePath(dirname(root), parent)
    && samePath(dirname(realpathSync(root)), parent), '隔离目录越界或为链接');
  return root;
}

/** 不接受相对路径、目录和不可执行的候选。 */
export function assertExecutable(path) {
  assert.ok(path && isAbsolute(path) && statSync(path).isFile(), '需要已安装的可执行文件绝对路径');
  accessSync(path, constants.X_OK);
  return path;
}

/** 候选必须是当前平台的原生 Worker，不允许误用解释器或转译架构。 */
export function assertWorker(path) {
  assertExecutable(path);
  assert.ok(!samePath(path, process.execPath), '不能用解释器代替编译 Worker');
  if (windows) assert.match(path, /\.exe$/i);
  if (process.platform === 'darwin') {
    execFileSync('/usr/bin/lipo', [path, '-verify_arch', process.arch === 'arm64' ? 'arm64' : 'x86_64']);
  }
  return path;
}

/** 在清空环境前解析实际工具，不保留用户 PATH 的其余部分。 */
export function isolatedPath() {
  const tools = [process.execPath, Bun.which('node'), Bun.which('typescript-language-server'), process.env.OMP_S15_PYTHON];
  const dirs = tools.map(tool => dirname(assertExecutable(tool)));
  if (windows) dirs.push(join(process.env.SystemRoot ?? process.env.SYSTEMROOT, 'System32'));
  else dirs.push('/usr/bin', '/bin', '/usr/sbin', '/sbin');
  return [...new Map(dirs.map(dir => [key(resolve(dir)), dir])).values()].join(delimiter);
}

/** 从 Worker 自身依赖解析同版、同架构的原生插件，缓存只写入本次隔离根。 */
export async function stageNatives(root) {
  const require = createRequire(join(repo, 'packages/worker/package.json'));
  const parent = require.resolve('@oh-my-pi/pi-natives/package.json');
  const tag = `${process.platform}-${process.arch}`;
  const leaf = createRequire(parent).resolve(`@oh-my-pi/pi-natives-${tag}/package.json`);
  const version = lockedOmpVersion;
  for (const manifest of [parent, leaf]) assert.equal(JSON.parse(await readFile(manifest, 'utf8')).version, version);
  const dir = join(root, 'natives');
  const file = `pi_natives.${tag}.node`;
  await mkdir(join(dir, version), { recursive: true });
  await copyFile(join(dirname(leaf), file), join(dir, version, file));
  return dir;
}
