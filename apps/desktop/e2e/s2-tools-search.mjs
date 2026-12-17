/** 共同的隔离文件提供固定命中、空结果、分页和定义位置；网页查询仅发向指定公开检索后端。 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { cold } from './s2-drive.mjs';
import { GateError, check } from './s2-profile.mjs';
import { card, openRecords, request, rowFor, sdkError, sdkHistory } from './s2-tools-view.mjs';

const paths = ['one/value.ts', 'nested/two/value.ts'];
const sources = {
  [paths[0]]: 'export const lookup = () => "SearchAnchor";\nconsole.log(lookup());\n',
  [paths[1]]: 'export const comparison = 19;\nconsole.log(comparison);\n',
  'app.ts': 'import { lookup } from "./one/value";\nconst result = lookup();\n',
  'large.txt': Array.from({ length: 55 }, (_, i) => `TailFixture_${String(i + 1).padStart(2, '0')}\n`).join(''),
  'literal.txt': 'Before the fixture\nliteral [ bracket\nAfter the fixture\n',
  'package.json': '{"name":"s2-tools-fixture","private":true}',
  'tsconfig.json': '{"compilerOptions":{"module":"CommonJS","target":"ES2020"}}',
};
const tool = (name, args) => ({ name, args });
const rawText = result => result.content.filter(part => part.type === 'text').map(part => part.text).join('\n').replaceAll('\\', '/');

async function prepare(ctx) {
  for (const [file, content] of Object.entries(sources)) {
    const path = join(ctx.workspace, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
}

function scenario({ name, settings, cases, seed = prepare }) {
  return { budget: cases.length + 3, settings, prepare: seed, async run(ctx) {
    ctx.phase(`实际 ${name} 调用、原文和专项显示`);
    const run = await request(ctx, name, cases.map(entry => tool(name, entry.args)), { sequential: name === 'todo' });
    const records = await run.complete();
    const history = await run.file();
    const results = await sdkHistory(history, records);
    for (const [i, spec] of cases.entries()) {
      const result = results.get(records[i].id);
      spec.proof(result, rawText(result));
      check(sdkError(result) === !!spec.error, 'SDK 实际检索状态与夹具预期不同');
    }
    async function inspect(root, stage) {
      await openRecords(root);
      for (const [i, spec] of cases.entries()) {
        const result = results.get(records[i].id);
        const count = typeof spec.count === 'function' ? spec.count(result) : spec.count;
        if (spec.genericError) {
          const row = rowFor(root, records[i].id);
          await row.and(ctx.page.locator('[data-state=error]')).waitFor();
          const toggle = row.locator('[data-specialized-toggle], button.tool-summary').first();
          if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
          const output = row.locator('[data-specialized-output], .tool-output').first();
          await output.waitFor();
          check(spec.raw.test(await output.innerText()), '真实检索失败的原文未显示');
          await row.scrollIntoViewIfNeeded();
        } else {
          const view = await card(root, records[i], { ...spec, count });
          const readable = await view.toggle.evaluate(button => {
            const arrow = button.querySelector('.tool-chevron');
            const title = button.querySelector('.tool-title') ?? button.querySelector('.tool-verb');
            const group = button.closest('.mixed-group');
            return arrow && title && group && arrow.getBoundingClientRect().left >= title.getBoundingClientRect().right - 1
              && parseFloat(getComputedStyle(title).fontSize) >= 15
              && getComputedStyle(group).backgroundColor !== 'rgba(0, 0, 0, 0)';
          });
          check(readable, '检索行的展开箭头应紧随标题，工具组应有可读字号和底色');
          if (spec.details) await spec.details(view.panel, result);
          if (spec.notice) check(spec.notice.test(await view.panel.innerText()), '真实检索截断未在专项卡显示');
          await view.panel.scrollIntoViewIfNeeded();
          if (stage === 'live') {
            await view.toggle.click();
            check(await view.toggle.getAttribute('aria-expanded') === 'false' && !await view.raw.isVisible(), '专项原文未随实际控件收起');
            await view.toggle.click();
            await view.raw.waitFor();
          }
        }
        await ctx.shot(`${stage}-${name}-${i + 1}`);
      }
    }
    await inspect(run.current, 'live');
    ctx.passed(`${name} 的真实调用、原文、专项显示与独立证据一致`, { calls: cases.length });
    const reopened = await cold(ctx, run.tag, history);
    await inspect(reopened.turn, 'cold');
    await reopened.unchanged();
    ctx.passed('专项工具可以冷回看，未创建 Worker 或重新请求');
  } };
}

const query = 'SQLite site:news.ycombinator.com';
const sourceList = result => result.details?.response?.sources ?? [];
const invalidGrepSkip = /Skip must be a non-negative number/i;

function exactPaths(actual) {
  return Array.isArray(actual) && JSON.stringify(actual.map(path => path.replaceAll('\\', '/')).sort()) === JSON.stringify([...paths].sort());
}

async function visiblePaths(panel) {
  const list = panel.getByRole('list', { name: '匹配位置' });
  check(await list.getByRole('listitem').count() === paths.length &&
    (await Promise.all(paths.map(path => list.getByText(path, { exact: true }).count()))).every(count => count === 1),
  '专项卡没有准确列出两个 SDK 文件位置');
}

export const scenarios = {
  'tools-grep': scenario({ name: 'grep', settings: { grep: { enabled: true } }, cases: [
    { args: { pattern: 'SearchAnchor', path: '.' }, summary: /SearchAnchor/, count: /1\s*处匹配/, raw: /SearchAnchor/,
      proof: (_, text) => check(text.includes('value.ts') && text.includes(sources[paths[0]].split('\n')[0]) && !text.includes('comparison'), 'grep 没有精确命中夹具中的唯一标记') },
    { args: { pattern: 'NeverPresent_92de', path: '.' }, summary: /NeverPresent_92de/, count: /未找到匹配/, raw: /no matches|无匹配/i,
      proof: (_, text) => check(/no matches/i.test(text) && !text.includes('SearchAnchor'), 'grep 空结果不是原生零匹配') },
    { args: { pattern: 'TailFixture_', path: 'large.txt' }, summary: /TailFixture_/, raw: /TailFixture_01/,
      notice: /截断|仅显示|分页|省略|部分|后续|结果不完整/,
      proof: (_, text) => check(text.includes('TailFixture_01') && text.includes('TailFixture_50') && !text.includes('TailFixture_55') &&
        /limit|skip|more|truncat|showing/i.test(text), 'grep 分页没有保留原生命中上限与提示') },
    { args: { pattern: '[', path: 'literal.txt' }, count: /1\s*处匹配/, raw: /literal \[ bracket/,
      proof: (result, text) => check(result.details?.matchCount === 1 && /^\*2[:|]literal \[ bracket$/m.test(text),
        '原生正则编译回退未在固定第 2 行查到字面字符') },
    { args: { pattern: 'TailFixture_', path: 'large.txt', skip: -1 }, error: true, genericError: true, raw: invalidGrepSkip,
      proof: (result, text) => check(sdkError(result) && invalidGrepSkip.test(text) && !text.includes('TailFixture_01'),
        '非法分页参数没有返回明确的原生校验错误') },
  ] }),
  'tools-glob': scenario({ name: 'glob', settings: { glob: { enabled: true } }, cases: [
    { args: { path: '**/value.ts' }, summary: /\*\*\/value\.ts/, count: /2\s*个文件/, raw: /^# one\/\r?\nvalue\.ts$/m,
      proof: (result, text) => {
        const grouped = text.trim().replaceAll('\r\n', '\n').split(/(?=^# )/m).map(section => section.trim()).sort();
        check(result.details?.fileCount === 2 && exactPaths(result.details.files) &&
          grouped.join('\n') === '# nested/two/\nvalue.ts\n# one/\nvalue.ts', 'glob 原生路径或目录分组未包含两个固定物理文件');
      }, details: visiblePaths },
    { args: { path: '**/never-exists.*' }, summary: /never-exists/, count: /未找到文件/, raw: /no files|未匹配/i,
      proof: (_, text) => check(/no files found/i.test(text), 'glob 无匹配时没有保留原生结果') },
  ] }),
  'tools-ast-grep': scenario({ name: 'ast_grep', settings: { astGrep: { enabled: true } }, cases: [
    { args: { pat: 'console.log($X)', path: '**/*.ts', lang: 'typescript' }, summary: /console\.log/,
      count: /2\s*处匹配/, raw: /^\*2[:|]console\.log\(lookup\(\)\);?$/m,
      proof: (result, text) => {
        const details = result.details;
        check(details?.matchCount === 2 && details.fileCount === 2 && exactPaths(details.files) &&
          exactPaths(details.fileMatches?.filter(file => file.count === 1).map(file => file.path)) &&
          /^# one\/\r?\n## value\.ts(?:#[0-9A-F]+)?\r?\n\*2[:|]console\.log\(lookup\(\)\);?$/mi.test(text) &&
          /^# nested\/two\/\r?\n## value\.ts(?:#[0-9A-F]+)?\r?\n\*2[:|]console\.log\(comparison\);?$/mi.test(text) &&
          text.split(/\r?\n/).filter(line => /^\*\d+[:|]/.test(line)).length === 2 &&
          !details.parseErrors?.length && !text.includes('result = lookup();'), '结构检索未返回两个指定 TypeScript 文件的第 2 行调用');
      }, details: visiblePaths },
  ] }),
  'tools-lsp': scenario({ name: 'lsp', settings: { lsp: { enabled: true } }, cases: [
    { args: { action: 'definition', file: 'app.ts', line: 2, symbol: 'lookup' }, summary: /app\.ts/, raw: /one\/value\.ts:1/,
      proof: (result, text) => {
        if (/not (?:running|configured|available|found|installed)|no (?:language|lsp)|failed to (?:start|spawn)|ENOENT/i.test(text) && !/one\/value\.ts:1/.test(text)) {
          throw new GateError('隔离项目缺少可用的原生 TypeScript 语言服务器；请在 PATH 提供兼容的 typescript-language-server 与 Node.js', '环境阻塞');
        }
        check(!result.isError && /one\/value\.ts:1/.test(text) && !/nested\/two\/value\.ts:1/.test(text), '原生语言服务未定位至固定的唯一定义');
      } },
  ] }),
  'tools-todo': scenario({ name: 'todo', cases: [
    { args: { op: 'init', items: ['初审夹具', '归档夹具'] }, count: /0\s*\/\s*2\s*已完成/, raw: /初审夹具/,
      proof: (_, text) => check(text.includes('初审夹具') && text.includes('归档夹具'), '原生 Todo 未建立两项任务') },
    { args: { op: 'start', task: '初审夹具' }, count: /0\s*\/\s*2\s*已完成/, raw: /初审夹具/,
      proof: result => check(result.details?.phases?.flatMap(phase => phase.tasks).some(task => task.content === '初审夹具' && task.status === 'in_progress'), '原生 Todo 未记录实际进行中的项目') },
    { args: { op: 'done', task: '初审夹具' }, count: /1\s*\/\s*2\s*已完成/, raw: /初审夹具/,
      proof: result => check(result.details?.phases?.flatMap(phase => phase.tasks).some(task => task.content === '初审夹具' && task.status === 'completed'), '原生 Todo 未存储实际完成状态') },
    { args: { op: 'done', task: '归档夹具' }, count: /2\s*\/\s*2\s*已完成/, raw: /归档夹具/,
      proof(result) {
        const tasks = result.details?.phases?.flatMap(phase => phase.tasks);
        check(tasks?.length === 2 && ['初审夹具', '归档夹具'].every(content => tasks.some(task =>
          task.content === content && task.status === 'completed')), '真实原生清单未完成两项，不能结束隔离轮');
      } },
  ] }),
  'tools-web-search': scenario({ name: 'web_search', settings: { web_search: { enabled: true },
    providers: { webKeyless: true, webSearchProviderChoice: true, webSearchTimeoutSeconds: 15 } },
  async seed(ctx) {
    const file = join(ctx.agent, 'config.yml');
    const settings = JSON.parse(await readFile(file, 'utf8'));
    settings.modelRoles.web = 'web/hackernews';
    await writeFile(file, JSON.stringify(settings));
  }, cases: [
    { args: { query, provider: 'hackernews', limit: 3 }, summary: /SQLite/, raw: /SQLite|https:/i,
      count: result => new RegExp(`${sourceList(result).length}\\s*个来源`),
      proof(result) {
        const response = result.details?.response;
        if (response?.provider !== 'hackernews' || !sourceList(result).length) {
          throw new GateError('指定公开 Hacker News 检索后端未返回来源；检查 Algolia 网络可用性及原生 web/hackernews 角色', '环境阻塞');
        }
        check(sourceList(result).length <= 3 && sourceList(result).every(source => /^https:\/\//.test(source.url)) &&
          sourceList(result).some(source => /sqlite/i.test(`${source.title} ${source.snippet}`)), '真实返回来源不符合公开查询及来源上限');
      }, async details(panel, result) {
        const list = panel.getByRole('list', { name: '网页来源' });
        const visible = await list.getByRole('listitem').allTextContents();
        const actual = sourceList(result);
        const output = await panel.locator('[data-specialized-output]').innerText();
        check(visible.length === actual.length && actual.every((source, i) => visible[i].includes(new URL(source.url).hostname) &&
          visible[i].includes(source.title) && output.includes(source.url)), '专项来源标题、站点或原文 URL 与实际检索不符');
      } },
  ] }),
};
