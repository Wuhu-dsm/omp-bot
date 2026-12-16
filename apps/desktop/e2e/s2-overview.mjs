/** C 综合概览真实模型离屏门禁。只按显式命令顺序运行隔离场景。 */
const groups = {
  presentation: { suite: () => import('./s2-overview-presentation.mjs'), names: ['overview-combined'] },
  runtime: { suite: () => import('./s2-overview-runtime.mjs'), names: ['overview-runtime', 'overview-handoff'] },
  recovery: { suite: () => import('./s2-overview-recovery.mjs'), names: ['overview-recovery'] },
  services: { suite: () => import('./s2-overview-services.mjs'), names: ['overview-services'] },
  widgets: { suite: () => import('./s2-overview-widgets.mjs'), names: ['overview-widgets-default', 'overview-widgets-off'] },
};
const cases = new Map(Object.values(groups).flatMap(({ names, suite }) => names.map(name => [name, suite])));
const args = process.argv.slice(2).filter(arg => arg !== '--live');
if (args.length === 1 && args[0] === '--list') {
  for (const [group, { names }] of Object.entries(groups)) console.log(`${group}: ${names.join(' ')}`);
} else if (!args.length || args.some(name => name !== '--all' && !cases.has(name) && !Object.hasOwn(groups, name))) {
  console.error('用法：node apps/desktop/e2e/s2-overview.mjs --list | --all | <分组或场景> […]');
  process.exitCode = 2;
} else {
  const { runCase } = await import('./s2-profile.mjs');
  const names = new Set(args.flatMap(name => name === '--all' ? [...cases.keys()] : groups[name]?.names ?? [name]));
  for (const name of names) {
    const { scenarios } = await cases.get(name)();
    if ((await runCase(name, scenarios[name])).status !== '通过') process.exitCode = 1;
  }
}
