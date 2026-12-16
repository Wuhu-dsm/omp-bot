/** 已有会话通过正式 /wt 路由迁移；从 SDK 历史、冷搜索和后续模型写入三处确认已切到新目录。 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { openCold } from './live-tools-view.mjs';
import { cold, mainInput, networkSnapshot, observed, pane, turn } from './s2-drive.mjs';
import { approveExact, instruction, select, tab, wide } from './s2-overview-fixture.mjs';
import { check } from './s2-profile.mjs';
import { cleanup, occupied } from './s2-worktrees-cleanup.mjs';
import { absent, git, gitSnapshot, journal, otherBranch, prepareRepo, samePath, settings, sourceBranch, withinRoot } from './s2-worktrees-git.mjs';
import { branchMenu, closeBranches, command, intent, liveHistory, newTree, openBranches, responseFor, toggle, visibleDirectory } from './s2-worktrees-view.mjs';

const migratedBranch = 'wt/s2-migrated';
const modelText = page => page.locator('#modelTrigger').innerText();
const messages = rows => rows.filter(row => row.type === 'message');
const initialAnswer = '迁移前已收到';
const continuedAnswer = '迁移后已写入';

async function migration(ctx) {
  ctx.phase('建立有真实历史、没有本地改动的受管工作树');
  const { marks, workspace } = ctx;
  await pane(ctx);
  const initial = gitSnapshot(ctx);
  await openBranches(ctx.page);
  await toggle(branchMenu(ctx.page)).click();
  await intent(ctx, sourceBranch, true);
  await closeBranches(ctx.page);
  const run = await turn(ctx, `${marks.before} 不调用工具，只回答「${initialAnswer}」。`, initialAnswer);
  await run.done();
  const from = newTree(ctx, initial.trees);
  const previous = await liveHistory(ctx, run, from.cwd);
  const model = await modelText(ctx.page);
  const sessionId = previous.rows[0].id;
  check(typeof sessionId === 'string' && Boolean(sessionId) && (await tab(ctx.page, run.id))?.pid > 0 &&
    git(ctx, from.cwd, 'status', '--porcelain=v1', '-z', '--untracked-files=all') === '' &&
    !run.events('tool_start').length && ctx.requests.length === 1 && ctx.requests[0].http === 200,
    '初始热会话未以无工具的真实模型轮在干净树中落盘');

  ctx.phase('热会话拒绝清理；重名 /wt 拒绝且保留历史');
  await occupied(ctx, from, previous.file);
  await select(ctx.page, run.id);
  await visibleDirectory(ctx, from.cwd);
  const before = gitSnapshot(ctx);
  const silent = networkSnapshot(ctx);
  const collision = `/wt ${otherBranch}`;
  await command(ctx.page, collision);
  const duplicate = ctx.page.getByText('新工作树分支已存在，请使用其他分支名', { exact: true });
  await duplicate.waitFor();
  const retained = await journal(previous.file);
  check(isDeepStrictEqual(gitSnapshot(ctx), before) && retained[0].id === sessionId && samePath(retained[0].cwd, from.cwd) &&
    isDeepStrictEqual(messages(previous.rows), messages(retained)) && await mainInput(ctx.page).inputValue() === collision,
    '重名迁移改变了原 Git 状态、原会话历史或待修改命令');
  await visibleDirectory(ctx, from.cwd);
  silent();

  ctx.phase('本机 /wt 移动同一历史标识与工作目录，不生成新模型轮');
  await command(ctx.page, `/wt ${migratedBranch}`);
  const notice = ctx.page.getByText(`已迁移至工作树 ${migratedBranch}`, { exact: true }).last();
  await notice.waitFor();
  await duplicate.waitFor({ state: 'hidden', timeout: 1000 });
  const feedback = await notice.evaluate(text => text.closest('.desktop-message').getBoundingClientRect().bottom);
  const composer = await mainInput(ctx.page).boundingBox();
  check(composer && feedback < composer.y, '迁移反馈遮住了主输入器或模型选择');
  const to = newTree(ctx, before.trees);
  check(to.branch === migratedBranch && git(ctx, to.cwd, 'rev-parse', 'HEAD') === git(ctx, from.cwd, 'rev-parse', 'HEAD'),
    '带参数的 /wt 没有从原会话检出建立指定分支');
  await visibleDirectory(ctx, to.cwd);
  const result = await observed(ctx, async () => {
    const rows = (await ctx.page.evaluate(() => window.ompDesktop.cold.listSessions())).filter(row => row.sessionId === sessionId);
    return rows.length === 1 && samePath(rows[0].cwd, to.cwd) && rows[0];
  }, '冷索引未把同一会话唯一绑定到迁移目录', 5000);
  const destination = result.sessionPath;
  check(withinRoot(join(ctx.agent, 'sessions'), destination) && dirname(destination) !== dirname(previous.file) &&
    await absent(previous.file), '迁移后仍保留旧路径或新路径越出隔离历史目录');
  const moved = await journal(destination);
  const tabs = await ctx.page.evaluate(() => window.ompDesktop.host.listTabs());
  check(moved[0].id === sessionId && samePath(moved[0].cwd, to.cwd), '迁移更换了会话标识或未更新历史头');
  check(isDeepStrictEqual(messages(moved), messages(previous.rows)), '迁移改写了原会话正文');
  check(!tabs.some(row => samePath(row.cwd, from.cwd) || samePath(row.sessionPath, previous.file)) &&
    await mainInput(ctx.page).inputValue() === '', '迁移后仍保留原内核或待发命令');
  // 切换作用域先撤下旧目录，再等待新目录的原生冷查询。
  await observed(ctx, async () => await modelText(ctx.page) === model, '切换工作树后未恢复原有模型', 10000);
  await responseFor(ctx.page, marks.before).getByText(initialAnswer, { exact: false }).last().waitFor();
  silent();
  await ctx.shot('worktrees-migration-live');

  ctx.phase('冷重开无模型出站；冷历史占用仍拒绝清理');
  const replay = await cold(ctx, marks.before, destination);
  await replay.turn.waitFor();
  await visibleDirectory(ctx, to.cwd);
  await responseFor(ctx.page, marks.before).getByText(initialAnswer, { exact: false }).last().waitFor();
  check(await modelText(ctx.page) === model && !await tab(ctx.page, run.id), '冷重开错误恢复了内核或丢失会话模型');
  await ctx.shot('worktrees-migration-cold');
  await occupied(ctx, to, destination);
  await replay.unchanged();

  ctx.phase('拒绝外部、脏与忽略树；取消后只安全清理迁移空出的原树');
  await cleanup(ctx, from, to, destination);
  await replay.unchanged();

  ctx.phase('重开后真实模型只在迁移后的目录写入并接续同一 SDK 历史');
  await openCold(ctx.page, { tag: marks.before });
  await visibleDirectory(ctx, to.cwd);
  const args = { path: '迁移后写入.txt', content: `${marks.written}\n` };
  const next = await turn(ctx, `${marks.next}\n${instruction('write', args)} 成功后只回答「${continuedAnswer}」。`, continuedAnswer);
  await approveExact(ctx, next, 'write', args, { cwd: to.cwd });
  await next.done();
  const history = await liveHistory(ctx, next, to.cwd);
  check(samePath(history.file, destination) && history.rows[0].id === sessionId &&
    isDeepStrictEqual(messages(history.rows).slice(0, messages(moved).length), messages(moved)) &&
    await readFile(join(to.cwd, args.path), 'utf8') === args.content && await absent(join(workspace, args.path)) &&
    await absent(previous.file) && await absent(from.cwd) && next.events('tool_start').length === 1 &&
    next.events('tool_end').length === 1 && !next.events('tool_end')[0].isError,
    '恢复后写到了原目录/新档案，或没有完整接续已迁移的实际历史');
  const traces = ctx.requests;
  check(traces.length === 3 && traces.every(row => row.model === ctx.model && row.http === 200 && row.dispatchedAt) &&
    traces[0].user.includes('before') && !traces[0].user.includes('next') &&
    traces.slice(1).every(row => row.user.includes('before') && row.user.includes('next')) &&
    traces[1].priorTools === 0 && traces[2].priorTools === 1,
    '本机迁移混入了真实模型轮，或恢复出的真实上下文没有接续原历史和工具结果');
  await ctx.shot('worktrees-migration-resumed-write');
  ctx.passed('重名未创建；/wt 迁移同一日志和模型；热冷占用、外部及脏树均拒绝，原树清理保留分支；恢复后的真实写入只发生在新目录',
    { modelRequests: 3, coldWorkers: 0, removedWorktrees: 1 });
}

/** 真实热会话、迁移及冷续发共享同一个独立 profile。 */
export const migrationCase = { marks: ['before', 'next', 'written'], budget: 3, window: wide, settings,
  prepare: ctx => prepareRepo(ctx, { foreign: true }), run: migration,
};
