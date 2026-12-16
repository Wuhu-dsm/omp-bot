/** 输入与账号门禁串行复用回环验收，不把临时资料交给其他场景。 */
import { runCase } from './s2-profile.mjs';

const suites = ['shell', 'actions', 'attachments', 'media', 'formula', 'accounts'];
const names = new Set(process.argv.slice(2));
if (!names.size) throw new Error('需指定 --list、--all、输入组名或具体场景');
let failed = false;
for (const suite of suites) {
  if (!names.has('--all') && !names.has('--list') && !names.has(suite) && !Array.from(names).some(v => v.startsWith('input-'))) continue;
  const { scenarios } = await import(`./s2-input-${suite}.mjs`);
  if (names.has('--list')) { console.log(`${suite}: ${Object.keys(scenarios).join(' ')}`); continue; }
  for (const [name, spec] of Object.entries(scenarios)) {
    const matched = names.delete(name);
    if (!matched && !names.has('--all') && !names.has(suite)) continue;
    if ((await runCase(name, spec)).status !== '通过') failed = true;
  }
  names.delete(suite);
}
if (Array.from(names).some(name => name !== '--list' && name !== '--all')) throw new Error('输入场景未注册');
if (failed) process.exitCode = 1;
