/** 在隔离的历史目录中验证冷态导航，不能靠唤醒内核补全搜索或分支。 */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withClipboardRestore } from './chat-motion.mjs';

/** 另一个项目包含同词记录，供第二次开窗时与 SDK 写入的会话交叉筛选。 */
export async function addColdProject(root, agent) {
  const cwd = join(root, '对照项目');
  const bucket = join(agent, 'sessions', 'contrast');
  await Promise.all([mkdir(cwd), mkdir(bucket)]);
  const path = join(bucket, 'contrast.jsonl');
  const content = [
    { type: 'session', version: 3, id: 'contrast', cwd, title: '离线对照' },
    { type: 'message', id: 'question', message: { role: 'user', content: '项目归属是什么？' } },
    { type: 'message', id: 'reply', message: { role: 'assistant', content: [{ type: 'text', text: '仅属于对照项目。' }] } },
  ].map(entry => JSON.stringify(entry)).join('\n') + '\n';
  await writeFile(path, content);
  return { path, content };
}

/** 从真实窗口完成搜索、设置定位、会话操作和分支跳转，确认不改写外部历史。 */
export async function coldNavigation({ page, app, shot, pids }, fixture) {
  const $ = selector => page.locator(selector);
  const input = $('.search-input');
  await page.keyboard.press('Control+k');
  await input.press('ArrowDown');
  await input.press('ArrowDown');
  await $('.search-group[data-kind=sessions] [aria-selected=true]').waitFor();
  await input.press('ArrowUp');
  await $('.search-group[data-kind=actions] [aria-selected=true]').waitFor();
  await input.fill('离线');
  const results = $('.search-group[data-kind=sessions] .search-row');
  await results.nth(1).waitFor();
  await $('.search-filter').click();
  await page.getByRole('menuitemradio', { name: '对照项目' }).click();
  assert.deepEqual(await results.locator('.search-title strong').allTextContents(), ['离线对照']);
  await shot('cold-filter');
  await input.press('Enter');
  await $('.stream-prose').getByText('仅属于对照项目。').waitFor();
  assert.match(await $('#headerBreadcrumb').innerText(), /对照项目/);

  await page.keyboard.press('Control+k');
  assert.equal(await input.inputValue(), '');
  await input.fill('运行中发送');
  await $('.search-scope').click();
  await page.getByRole('menuitemradio', { name: '设置' }).click();
  assert.equal(await input.inputValue(), '运行中发送');
  await input.press('Enter');
  await $('.settings-panel input[name=mode][value=followUp]:checked:focus').waitFor({ state: 'attached' });
  await page.keyboard.press('Control+f');
  await page.keyboard.type('Ctrl+K');
  await $('.settings-binding').filter({ hasText: '全局搜索' }).waitFor();
  await page.keyboard.press('Escape');
  await $('.settings-panel input[name=mode]:checked').waitFor({ state: 'attached' });
  await page.keyboard.press('Escape');
  await $('#overlay').waitFor({ state: 'hidden' });

  const source = $('[data-session-row][aria-current=true]');
  await source.hover();
  await source.locator('[data-session-more]').click();
  await $('[data-act=rename]').click();
  await $('.m2-session-edit').fill('只改列表标题');
  await $('.m2-session-edit').press('Enter');
  await $('.m2-crumb-title').filter({ hasText: '只改列表标题' }).waitFor();
  await source.press('Alt+Shift+p');
  const pinned = $('.m2-session-row.is-pinned');
  await pinned.getByText('只改列表标题').waitFor();
  assert.equal(await $('.m2-proj-group .m2-session-title').filter({ hasText: '只改列表标题' }).count(), 0);
  await $('.stream-actions [data-action=fork]').click();
  await $('.stream-parent').waitFor();
  await $('#chatInput').fill('留在分支的草稿');
  await pinned.hover();
  await pinned.locator('[data-session-more]').click();
  const menuColors = await page.evaluate(() => {
    const hide = document.querySelector('[data-act=hide]');
    const del = document.querySelector('[data-act=delete]');
    const probe = document.createElement('span');
    probe.style.color = 'var(--status-error)';
    document.body.append(probe);
    const danger = getComputedStyle(probe).color;
    probe.remove();
    return {
      hideDanger: hide.classList.contains('danger'),
      hideColor: getComputedStyle(hide).color,
      delDanger: del.classList.contains('danger'),
      delColor: getComputedStyle(del).color,
      danger,
    };
  });
  assert.equal(menuColors.hideDanger, false, '从列表隐藏不应使用危险红样式');
  assert.notEqual(menuColors.hideColor, menuColors.danger);
  assert.equal(menuColors.delDanger, true, '删除菜单项必须使用危险红样式');
  assert.equal(menuColors.delColor, menuColors.danger);
  await withClipboardRestore(app, [fixture.path], async () => {
    await $('[data-act=copy]').click();
    await page.getByText('已复制会话路径').waitFor();
    assert.equal(await app.evaluate(async ({ clipboard }) => await clipboard.readText()), fixture.path);
    // 跳过系统剪贴板写入时菜单仍在；仅实际复制关闭后才需要重新打开。
    await pinned.hover();
    await pinned.locator('[data-session-more]').click();
  });
  await $('[data-act=hide]').click();

  await pinned.waitFor({ state: 'detached' });
  assert.equal(await $('.stream-parent').count(), 0);
  assert.equal(await $('#chatInput').inputValue(), '留在分支的草稿');
  assert.equal(await $('.stream-prose').innerText(), '仅属于对照项目。');
  assert.equal(await readFile(fixture.path, 'utf8'), fixture.content);
  assert.equal(pids.size, 0);
  assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), []);
  await shot('independent-branch');
  console.log('跨组键盘导航、跨项目过滤、设置定位、重命名、置顶及隐藏来源后分支独立通过');
}
