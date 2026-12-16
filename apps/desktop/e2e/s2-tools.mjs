/** M2-S2 第四项离屏门禁。只按用户选择运行真实模型场景；默认不启动桌面或供应商。 */
import { fileURLToPath } from 'node:url';

const groups = {
  read: { suite: () => import('./s2-tools-read.mjs'), names: ['tools-read-bundles', 'tools-read-picture'] },
  changes: { suite: () => import('./s2-tools-changes.mjs'), names: ['tools-edit-apply-patch', 'tools-edit-sloppy', 'tools-edit-failed'] },
  search: { suite: () => import('./s2-tools-search.mjs'), names: ['tools-grep', 'tools-glob', 'tools-ast-grep', 'tools-lsp', 'tools-todo', 'tools-web-search'] },
  computer: { suite: () => import('./s2-tools-computer.mjs'), names: ['tools-computer-settings', 'tools-computer-capabilities', 'tools-computer-deny', 'tools-computer-stop'] },
  native: { suite: () => import('./s2-tools-native.mjs'), names: ['tools-computer-screenshot'] },
};
const cases = new Map(Object.values(groups).flatMap(({ names, suite }) => names.map(name => [name, suite])));
const args = process.argv.slice(2).filter(arg => arg !== '--live');
const usage = '用法：node apps/desktop/e2e/s2-tools.mjs --list | --all | --private-desktop | <分组或场景> […]';
if (args.length === 1 && ['--list', '--help'].includes(args[0])) {
  console.log(usage);
  for (const [group, { names }] of Object.entries(groups)) console.log(`${group}: ${names.join(' ')}`);
  console.log('前置：正式桌面和 Worker 构建产物、OMP_S2_BUN（Bun 1.4.5 绝对路径）、TEMP/TMP/TMPDIR=D:/tmp，以及已登记的本机真实供应商。');
  console.log('原生截图只通过 --private-desktop 在 Windows 独立 desktop 运行；普通桌面不会截图、接管或输入。');
  console.log('报告和 Electron 实景 PNG：out/m2-s2/live/<场景>-<随机标识>/');
} else if (args.length === 1 && args[0] === '--private-desktop') {
  const { runPrivateDesktop } = await import('./s2-tools-native.mjs');
  try { process.exitCode = await runPrivateDesktop(fileURLToPath(import.meta.url)); }
  catch (error) { console.error(error.message); process.exitCode = 3; }
} else if (!args.length || args.some(name => name !== '--all' && !cases.has(name) && !Object.hasOwn(groups, name))) {
  console.error(usage);
  process.exitCode = 2;
} else {
  const { runCase } = await import('./s2-profile.mjs');
  const { gatedCase } = await import('./s2-tools-view.mjs');
  const names = new Set(args.flatMap(name => name === '--all' ? [...cases.keys()] : groups[name]?.names ?? [name]));
  for (const name of names) {
    const { scenarios } = await cases.get(name)();
    const result = await gatedCase(runCase, name, scenarios[name]);
    if (result.status !== '通过') process.exitCode = 1;
  }
}
