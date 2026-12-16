/** 真实仓库由每个隔离场景在首个窗口出现前独立创建。 */
import { runCase } from './s2-profile.mjs';
import { worktreeCases } from './s2-worktrees-cases.mjs';

const names = new Set(process.argv.slice(2));
if (names.has('--list')) console.log(Object.keys(worktreeCases).join('\n'));
else {
  if (!names.size) throw new Error('需指定 --list、--all 或工作树场景');
  for (const [name, spec] of Object.entries(worktreeCases)) {
    if (!names.delete(name) && !names.has('--all')) continue;
    if ((await runCase(name, spec)).status !== '通过') process.exitCode = 1;
  }
  names.delete('--all');
  if (names.size) throw new Error('工作树场景未注册');
}
