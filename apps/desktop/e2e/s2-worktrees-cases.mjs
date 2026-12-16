/** 分支与工作树的正式离屏验收入口：每个场景由 runCase 启动独立的 Git 与会话环境。 */
import { firstSendCase } from './s2-worktrees-first-send.mjs';
import { migrationCase } from './s2-worktrees-migration.mjs';
import { selectionCase } from './s2-worktrees-selection.mjs';

/** 只注册当前切片确认的页面场景。 */
export const worktreeCases = {
  'worktrees-selection': selectionCase,
  'worktrees-first-send': firstSendCase,
  'worktrees-migration-cleanup': migrationCase,
};
