/** A 子代理与模型真实桌面门禁。每个命名项使用独立配置、会话和模型回环。 */
import { rubric, score } from './s2-rubric.mjs';

const groups = {
  settings: ['definitions', 'linked-definition', 'models'],
  generation: ['generation-offline', 'generation', 'generation-cancel', 'generation-failure', 'generation-invalid'],
  dispatch: ['groups', 'role-rebind', 'eval-agent', 'eval-workpool', 'depth', 'role-denied', 'rejected-dispatch'],
  runtime: ['concurrent', 'stop-pending', 'stop-round', 'stop-tree', 'stop-race', 'handoff', 'retry-recovered', 'retry-exhausted'],
  presentation: ['view'],
};
const magic = {
  magic: ['magic-words', 'magic-tools-closed', 'magic-tools-task', 'magic-tools-eval', 'magic-tools-open',
    'magic-queue', 'magic-withdraw', 'magic-steer', 'magic-editor', 'magic-projects', 'magic-switch-off', 'magic-subagent', 'magic-model-switch'],
};
const allGroups = { ...groups, ...magic };
const cases = new Map(Object.entries(groups).flatMap(([group, names]) => names.map(name => [name, group])));
const args = process.argv.slice(2).filter(arg => arg !== '--live');
const allCases = new Map([...cases, ...magic.magic.map(name => [name, 'magic'])]);
if (args.length === 1 && args[0] === '--list') {
  for (const [group, names] of Object.entries(allGroups)) console.log(`${group}: ${names.join(' ')}`);
} else if (args.length === 1 && args[0] === '--rubric') {
  console.log(JSON.stringify(rubric, null, 2));
} else if (!args.length || args.some(name => name !== '--all' && !allCases.has(name) && !Object.hasOwn(allGroups, name))) {
  console.error('用法：node apps/desktop/e2e/s2-live.mjs --list | --rubric | --all（A） | magic（B） | <分组或场景> […]');
  process.exitCode = 2;
} else {
  const names = [...new Set(args.flatMap(arg => arg === '--all' ? [...cases.keys()] : allGroups[arg] ?? arg))];
  const { runCase } = await import('./s2-profile.mjs');
  const suites = {
    settings: () => import('./s2-settings.mjs'), generation: () => import('./s2-generation.mjs'),
    dispatch: () => import('./s2-dispatch.mjs'), runtime: () => import('./s2-runtime.mjs'),
    presentation: () => import('./s2-view.mjs'), magic: () => import('./s2-magic.mjs'),
  };
  const reports = [];
  for (const name of names) {
    const { scenarios } = await suites[allCases.get(name)]();
    const result = await runCase(name, scenarios[name]);
    reports.push(result);
    if (result.status !== '通过') process.exitCode = 1;
  }
  const aReports = reports.filter(report => cases.has(report.name));
  if (aReports.length === cases.size) {
    const grade = score(aReports);
    console.log(JSON.stringify(grade));
    if (!grade.qualified) process.exitCode = 1;
  }
}
