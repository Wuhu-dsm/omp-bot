/** 首发才创建工作树；两个真实会话用相同相对文件名读取各自检出，并冷开验证附件与归属。 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { openCold } from './live-tools-view.mjs';
import { cold, mainInput, networkSnapshot, pane, turn } from './s2-drive.mjs';
import { approveExact, instruction, select, wide } from './s2-overview-fixture.mjs';
import { check } from './s2-profile.mjs';
import {
  absent, attachedName, git, gitSnapshot, otherBranch, prepareRepo, settings, shared, sourceBranch, staged, untracked,
} from './s2-worktrees-git.mjs';
import {
  attach, branchChoice, branchMenu, closeBranches, draftAttachment, intent, liveHistory, newTree, openBranches, quietWelcome,
  readInTree, readTurn, receipt, responseFor, toggle, turnFor, visibleDirectory,
} from './s2-worktrees-view.mjs';

const written = '本轮结果.txt';

async function writeInTree(ctx, session, tree, mark) {
  await select(ctx.page, session.id);
  await visibleDirectory(ctx, tree.cwd);
  const args = { path: written, content: `${mark}\n` };
  const run = await turn(ctx, `${instruction('write', args)} 成功后只回答「写入完成」。`, '写入完成');
  check(session.id === run.id && await absent(join(tree.cwd, written)), '会话切换未生效，或同名文件意外存在');
  await approveExact(ctx, run, 'write', args, { cwd: tree.cwd });
  await run.done();
  check(run.events('tool_end').length === 1 && !run.events('tool_end')[0].isError &&
    await readFile(join(tree.cwd, written), 'utf8') === args.content, '所选会话未写入实际工作树');
}

async function firstSend(ctx) {
  const { page, marks, workspace } = ctx;
  ctx.phase('首发前无工作树；携带暂存、未暂存、未跟踪与选中文件');
  await pane(ctx);
  const quiet = quietWelcome(ctx);
  const initial = gitSnapshot(ctx);
  const sourceStatus = git(ctx, workspace, 'status', '--porcelain=v1', '-z', '--untracked-files=all');
  const attachment = attachedName(ctx);
  await attach(ctx);
  await openBranches(page);
  await toggle(branchMenu(page)).click();
  await intent(ctx, sourceBranch, true);
  await closeBranches(page);
  check(isDeepStrictEqual(gitSnapshot(ctx), initial), '填写首发意图就修改了 Git');
  await quiet();
  await ctx.shot('worktrees-first-send-pending');

  const first = await readTurn(ctx, marks.first);
  const firstTree = newTree(ctx, initial.trees);
  check(/^wt\/\d{8}-\d{6}$/.test(firstTree.branch) &&
    git(ctx, firstTree.cwd, 'rev-parse', 'HEAD') === git(ctx, workspace, 'rev-parse', sourceBranch),
    '当前分支首发没有使用锁定 OMP 自动名和原分支提交');
  for (const cwd of [firstTree.cwd, workspace]) {
    check(git(ctx, cwd, 'show', `:${staged}`) === '暂存内容\n' &&
      await readFile(join(cwd, staged), 'utf8') === '未暂存内容\n' &&
      await readFile(join(cwd, untracked), 'utf8') === '未跟踪内容\n' &&
      await readFile(join(cwd, shared), 'utf8') === `${marks.current}\n`,
    '当前分支首发没有完整携带索引、工作区和未跟踪文件，或错误清理源目录');
  }
  await readInTree(ctx, first, firstTree, marks.current);
  const firstHistory = await liveHistory(ctx, first, firstTree.cwd);
  const sent = receipt(turnFor(page, marks.first), attachment);
  await sent.waitFor();
  check(!await draftAttachment(ctx).count() && await mainInput(page).inputValue() === '', '首发后未清空本轮草稿和附件');
  await ctx.shot('worktrees-first-send-live');

  ctx.phase('未检出分支快照与两个同名文件各自的真实模型结果');
  await pane(ctx);
  const snapshot = gitSnapshot(ctx);
  const silent = networkSnapshot(ctx);
  await openBranches(page);
  await branchChoice(branchMenu(page), otherBranch).click();
  await intent(ctx, otherBranch, true);
  await closeBranches(page);
  check(isDeepStrictEqual(gitSnapshot(ctx), snapshot), '切换另一分支时提前写入 Git');
  silent();
  const second = await readTurn(ctx, marks.second);
  const secondTree = newTree(ctx, snapshot.trees);
  check(first.id !== second.id && /^wt\/\d{8}-\d{6}(?:-\d+)?$/.test(secondTree.branch) &&
    git(ctx, secondTree.cwd, 'rev-parse', 'HEAD') === git(ctx, workspace, 'rev-parse', otherBranch) &&
    git(ctx, secondTree.cwd, 'status', '--porcelain=v1', '-z', '--untracked-files=all') === '' &&
    await absent(join(secondTree.cwd, untracked)) && await readFile(join(secondTree.cwd, shared), 'utf8') === `${marks.topic}\n`,
    '另一分支没有独立干净检出，或错误重放了主分支的改动');
  await readInTree(ctx, second, secondTree, marks.topic);
  const secondHistory = await liveHistory(ctx, second, secondTree.cwd);
  check(dirname(firstHistory.file) !== dirname(secondHistory.file) && git(ctx, workspace, 'branch', '--show-current').trim() === sourceBranch &&
    git(ctx, workspace, 'status', '--porcelain=v1', '-z', '--untracked-files=all') === sourceStatus,
    '两个会话混用 SDK 路径，或源目录当前分支/改动遭篡改');

  const traces = ctx.requests;
  check(traces.length === 4 && traces.every(row => row.http === 200 && row.dispatchedAt && row.model === ctx.model) &&
    traces.slice(0, 2).every(row => row.user.includes('first') && row.user.includes('attachment') && !row.user.includes('second')) &&
    traces.slice(2).every(row => row.user.includes('second') && !row.all.some(key => ['first', 'current', 'attachment'].includes(key))) &&
    traces[0].priorTools === 0 && !traces[0].all.includes('current') && traces[1].priorTools === 1 && traces[1].all.includes('current') &&
    traces[2].priorTools === 0 && !traces[2].all.includes('topic') && traces[3].priorTools === 1 && traces[3].all.includes('topic'),
    '实际回环请求未收到首发附件／精确工具结果，或两个会话串用了提示和文件');
  check(!await receipt(turnFor(page, marks.second), attachment).count(), '另一会话显示了此前的附件');

  ctx.phase('两会话交替写入同名文件，各自历史和工作区独立');
  await writeInTree(ctx, first, firstTree, marks.writeFirst);
  check(await absent(join(secondTree.cwd, written)), '首个会话写入了另一工作树');
  await writeInTree(ctx, second, secondTree, marks.writeSecond);
  check(await readFile(join(firstTree.cwd, written), 'utf8') === `${marks.writeFirst}\n` &&
    await absent(join(workspace, written)), '另一个会话覆盖了之前的写入或修改了源目录');
  check(traces.length === 8 && traces.slice(4).every((row, index) => row.http === 200 && row.model === ctx.model &&
    row.user.includes(index < 2 ? 'writeFirst' : 'writeSecond') && !row.all.includes(index < 2 ? 'writeSecond' : 'writeFirst')),
    '相互隔离的真实模型写入串用了会话上下文');

  ctx.phase('从冷搜索独立恢复两个会话，首发附件仍只在原轮');
  const replay = await cold(ctx, marks.first, firstHistory.file);
  await visibleDirectory(ctx, firstTree.cwd);
  await responseFor(ctx.page, marks.first).getByText(marks.current, { exact: false }).last().waitFor();
  await receipt(replay.turn, attachment).waitFor();
  await ctx.shot('worktrees-first-send-cold');
  const settledSecond = await readFile(secondHistory.file);
  await openCold(ctx.page, { tag: marks.second });
  await visibleDirectory(ctx, secondTree.cwd);
  await responseFor(ctx.page, marks.second).getByText(marks.topic, { exact: false }).last().waitFor();
  check(!await receipt(turnFor(ctx.page, marks.second), attachment).count() && (await readFile(secondHistory.file)).equals(settledSecond),
    '冷读取串用首发附件或改写另一会话历史');
  await replay.unchanged();
  ctx.passed('两次首发各建一棵对应提交的工作树，真实模型独立读写同名文件，首发附件与会话目录在冷读后仍隔离',
    { worktrees: 2, modelRequests: 8, coldWorkers: 0 });
}

/** 两个真实会话、分别单次批准读和写、一次冷重开。 */
export const firstSendCase = { marks: ['first', 'second', 'current', 'topic', 'attachment', 'writeFirst', 'writeSecond'],
  budget: 8, window: wide, settings,
  async prepare(ctx) {
    await prepareRepo(ctx, { changes: true });
    await writeFile(join(ctx.workspace, attachedName(ctx)), '真实文件选择器的首发引用\n');
  },
  run: firstSend,
};
