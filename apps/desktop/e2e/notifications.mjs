/** 使用隔离配置和真实编译产物验证通知派发、回跳与冷重开，不向系统展示横幅。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { openWindow, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';
import { observe } from './notification-driver.mjs';
import { rounds } from './notification-rounds.mjs';
import { reading, indicators } from './notification-reading.mjs';
import { requests, failures, disconnections } from './notification-outcomes.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-notices-'));
const workspace = join(root, '工作台验收');
const agent = join(root, 'agent');
const profile = join(root, 'profile');
const output = resolve(import.meta.dirname, '../../../out/m1-s1.1/notifications');
const report = { nativeBannerShown: false, title: 'omp-bot', scenarios: [], verifiedClicks: 0, windows: [] };
let provider;

async function run(action) {
  const win = await openWindow(root, workspace, output, false);
  try {
    const driver = await observe(win, provider, report);
    const result = await action(driver);
    await driver.expectNotices('退出前无额外通知');
    await win.close();
    report.windows.push({ offscreen: true, visible: false, focusable: false, workersReaped: win.pids.size, pageErrors: 0 });
    return result;
  } catch (error) {
    return win.failure(error);
  }
}

async function live(driver) {
  await rounds(driver);
  await reading(driver);
  const request = await indicators(driver);
  await requests(driver, request, workspace);
  await failures(driver);
  await disconnections(driver);
  const tabs = await driver.page.evaluate(() => window.ompDesktop.host.listTabs());
  const paths = [];
  for (const index of [0, 1]) {
    await driver.marked(index);
    const id = await driver.row(index).getAttribute('data-session-row');
    const { sessionPath } = tabs.find(tab => tab.tabId === id);
    assert.ok(isAbsolute(sessionPath) && sessionPath !== id);
    paths.push(sessionPath);
  }
  return paths;
}

async function persisted(paths) {
  const prefs = JSON.parse(await readFile(join(profile, 'preferences.json'), 'utf8'));
  assert.deepEqual(prefs.unread.toSorted(), paths.toSorted());
}

async function cold({ page, shot, row, marked, pids, expectNotices }, remaining) {
  const idle = async () => {
    assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), []);
    assert.equal(pids.size, 0);
  };
  await page.locator('#welcomeInput').waitFor();
  await idle();
  if (remaining === 2) {
    await marked(0);
    await marked(1);
    await page.reload();
    await page.locator('#welcomeInput').waitFor();
    await idle();
    await shot('cold-unread');
  }
  await marked(0, remaining > 0);
  await marked(1, remaining > 1);
  await row(3).waitFor({ state: 'detached' });
  await expectNotices('冷重开不重放');
  if (!remaining) return;
  const index = remaining - 1;
  await row(index).click();
  await settled(page, index ? '纪要归档已核实' : '发布记录已归档');
  await marked(index, false);
  if (index) await marked(0);
  await idle();
  await expectNotices('冷读只清当前会话');
}

try {
  await Promise.all([agent, workspace, join(root, 'natives'), profile, output].map(dir => mkdir(dir, { recursive: true })));
  await writeFile(join(workspace, 'probe.txt'), '发布清单：构建、迁移、回滚。\n');
  await writeFile(join(workspace, 'second.txt'), '未写入');
  provider = await offlineProvider(agent);
  const paths = await run(live);
  assert.deepEqual(provider.queue, []);
  // 在内核正常退出记录写完后取基线，冷态阅读不得改写任何一份历史。
  const history = () => Promise.all(paths.map(async path => {
    const { size, mtimeMs } = await stat(path);
    return [size, mtimeMs];
  }));
  const original = await history();
  for (let remaining = paths.length; remaining >= 0; remaining--) {
    await persisted(paths.slice(0, remaining));
    await run(driver => cold(driver, remaining));
    assert.deepEqual(await history(), original);
  }
  report.notifications = report.scenarios.reduce((sum, step) => sum + step.count, 0);
  await writeFile(join(output, 'result.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(`通过：离屏通知 ${report.notifications} 条，点击回跳 ${report.verifiedClicks} 次，无系统横幅。`);
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
