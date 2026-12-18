/** 顾问的本机写入只经真实 SDK 审批，主轮结束后审批仍归顾问。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-advisor-tools-'));
const output = resolve(import.meta.dirname, '../../../out/advisor-tools');
const agent = join(root, 'agent');
const workspace = join(root, 'workspace');
const model = 'offline-fast';
const advisor = '文件复核';
let stub;
let win;

try {
  await Promise.all([agent, workspace, output].map(path => mkdir(path, { recursive: true })));
  stub = await offlineProvider(agent, { advisorModel: model });
  await writeFile(join(agent, 'config.yml'), 'retry:\n  enabled: false\nadvisor:\n  enabled: true\ntools:\n  approval:\n    write: ask\n');
  await writeFile(join(agent, 'WATCHDOG.yml'), `advisors:\n  - name: ${advisor}\n    model: localtest/${model}\n    tools: [write]\n    reviewMode: agent-end\n`);
  win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  const { page, shot, events } = win;
  const approval = page.locator('.qa-card[data-prompt="approval"]');
  const progress = page.locator('[data-advisor-progress]');
  await page.locator('#permissionTrigger').click();
  await page.locator('.cp-menu-permissions [data-choice="always-ask-cached"]').click();
  for (const [index, decision] of ['批准', '拒绝', '停止'].entries()) {
    const name = `fixture-${index}.txt`;
    const target = join(workspace, name);
    const text = `顾问写入验证 ${index}`;
    const start = events.length;
    stub.queue.push({ parts: [`主轮结束 ${index}`] });
    stub.advisorQueue.push({ tool: 'write', args: { path: name, content: text } });
    if (decision !== '停止') stub.advisorQueue.push({ parts: ['复核结束。'] });
    await send(page, `运行受控顾问写入案例 ${index}。`, 'button');
    await approval.waitFor();
    await page.locator('.stream-turn[data-latest][data-stage="done"]').getByText(`主轮结束 ${index}`).waitFor();
    assert.deepEqual(await approval.locator('.qa-label').allTextContents(), ['仅允许这一次', '拒绝']);
    const requests = events.slice(start).filter(event => event.kind === 'ui_request' && event.request.meta?.approval);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].request.meta.advisor, advisor);
    await assert.rejects(readFile(target), { code: 'ENOENT' });
    if (decision === '停止') {
      await page.locator('#sendChatBtn[data-action="stop"]').click();
    } else {
      if (decision === '拒绝') await approval.locator('.qa-label').filter({ hasText: /^拒绝$/ }).click();
      else await shot('01-advisor-approval');
      await approval.locator('.qa-commit').click();
    }
    await approval.waitFor({ state: 'hidden' });
    await progress.waitFor({ state: 'hidden' });
    if (decision === '批准') assert.equal((await readFile(target, 'utf8')).trim(), text);
    else await assert.rejects(readFile(target), { code: 'ENOENT' });
  }
  await win.close();
  console.log(JSON.stringify({ advisorApprovals: 3, authorizedWrites: 1, deniedOrCancelledWrites: 0 }));
} catch (error) {
  if (!win) throw error;
  await win.failure(error);
} finally {
  stub?.close();
  await rm(root, { recursive: true, force: true }).catch(error => {
    if (process.platform !== 'win32' || error.code !== 'EBUSY') throw error;
    console.warn('隔离测试目录仍被系统进程占用');
  });
}
if (process.platform === 'win32') process.exit(0);
