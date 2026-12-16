/** 只进入原生 OAuth 的本机待确认状态：从不打开、复制或提交授权，也不读取系统剪贴板。 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { button, networkSnapshot } from './s2-drive.mjs';
import { check, until } from './s2-profile.mjs';

async function noPrivateLogs(directory, marker) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await noPrivateLogs(path, marker);
    else if (entry.isFile() && /(?:\.(?:log|jsonl|txt|json)$|^log(?:\.old)?$)/i.test(entry.name)) {
      check(!(await readFile(path)).includes(marker), '隔离日志或历史不应含有未提交内容');
    }
  }
}

async function unsignedOpenRouter(ctx) {
  const { page } = ctx;
  await page.locator('#modelTrigger').click();
  await page.locator('#manageProviders').click();
  const settings = page.locator('[data-provider-settings]');
  const entry = settings.locator('[data-provider-brand=OpenRouter]');
  await entry.waitFor();
  await settings.and(page.locator('[aria-busy=false]')).waitFor();
  check(await entry.locator('.provider-signed-in').count() === 0, '原生账号目录意外显示已登录');
  return { settings, entry };
}

export const scenarios = {
  'input-accounts': {
    marks: ['masked'], budget: 0, offline: true,
    async run(ctx) {
      ctx.phase('登录只到原生待人工确认');
      const assertOffline = networkSnapshot(ctx);
      const { page } = ctx;
      const { settings, entry } = await unsignedOpenRouter(ctx);
      await entry.click();
      const flow = settings.locator('[data-provider-step=question]');
      const field = flow.locator('[data-provider-answer]');
      await field.waitFor();
      await flow.locator('[data-provider-link=open]').waitFor();
      check(await flow.getByText('粘贴完整回调地址、授权码或 OpenRouter API 密钥', { exact: true }).isVisible(),
        '并非选定的原生 OpenRouter 回填问题，未输入探针');
      check(await field.getAttribute('type') === 'password' && await field.getAttribute('autocomplete') === 'off',
        '原生手动回调必须是禁用自动填充的密码控件');
      // 不是授权码或密钥，仅为离屏 DOM 和磁盘泄漏探针；绝不提交。
      const marker = ctx.marks.masked;
      let logged = false;
      page.on('console', event => { logged ||= event.text().includes(marker); });
      page.on('pageerror', error => { logged ||= error.message.includes(marker); });
      await field.fill(marker);
      check(await field.evaluate(input => input.value.length > 0 && !input.hasAttribute('value') &&
        getComputedStyle(input).webkitTextSecurity === 'disc'), '密码控件未掩码，或者出现了明文属性');
      check(!await page.locator('body').evaluate((body, value) => body.outerHTML.includes(value), marker), '页面或属性泄露输入');
      check(await field.evaluate(input => ['copy', 'cut', 'dragstart'].every(type => {
        const data = new DataTransfer();
        const event = type === 'dragstart' ? new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }) :
          new ClipboardEvent(type, { bubbles: true, cancelable: true, clipboardData: data });
        return !input.dispatchEvent(event) && data.types.length === 0;
      })), '密码输入没有阻止导出事件');
      await ctx.shot('accounts-masked');
      // 焦点移出登录表单清除草稿，再次填写后验证原生取消路径。
      await button(settings, '取消登录').focus();
      check(await field.evaluate(input => input.value === ''), '离开密码输入后仍保留草稿');
      await field.fill(marker);
      await button(settings, '取消登录').click();
      await entry.waitFor();
      await settings.and(page.locator('[aria-busy=false]')).waitFor();
      check(await field.count() === 0 && await entry.locator('.provider-signed-in').count() === 0, '取消后仍保留密码框或账号');
      check(!JSON.stringify(ctx.win.events).includes(marker), '宿主会话事件含未提交的值');
      check((await page.evaluate(() => window.ompDesktop.host.listTabs())).length === 0, '账号取消触发了会话内核');
      assertOffline();
      await ctx.shot('accounts-cancelled');
      await ctx.close();
      check(!logged, '渲染器日志包含未提交的值');
      for (const dir of ['agent', 'profile', 'xdg-state', 'home/.omp/logs']) await noPrivateLogs(join(ctx.root, dir), marker);
      ctx.phase('重开独立目录验证未保存账号');
      await ctx.launch();
      const reopened = await unsignedOpenRouter(ctx);
      await until(async () => await reopened.entry.isVisible() && await reopened.settings.getAttribute('aria-busy') === 'false',
        '重开后没有读到原生账号目录');
      await ctx.page.locator('.settings-close').click();
      await ctx.page.locator('#modelTrigger').click();
      await ctx.page.locator('#currentModel').click();
      const ordinary = ctx.page.locator(`#modelList [data-provider=${JSON.stringify(ctx.provider)}][data-model=${JSON.stringify(ctx.model)}]`);
      await ordinary.click();
      check((await ctx.page.evaluate(() => window.ompDesktop.host.listTabs())).length === 0, '普通模型点选触发了会话内核');
      assertOffline();
      check(ctx.requests.length === 0 && ctx.report.catalog === 0, '离线账号流程发生模型调用或在线目录查询');
      ctx.passed('真实原生 OAuth 只进入待人工确认，取消、关闭、重开无账号；未访问授权页或提交答复',
        { accounts: 0, sessionKernels: 0, inference: 0, catalog: 0 });
      ctx.passed('离屏原生密码框无明文属性，拒绝复制、剪切、拖出；离开清空，宿主事件和隔离日志不含未提交值');
      ctx.passed('普通模型仍可从隔离目录点选，不发起推理或在线刷新');
    },
  },
};
