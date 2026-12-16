import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ComputerControl } from '../computer-settings';
import { searchGroups } from '../search-data';
import { findSettings, settingsDestination } from '../settings-catalog';

test('设置内能按能力开关和原生策略查找，工作台全局搜索直达电脑操作页', () => {
  const local = (query: string) => findSettings(query).flatMap(group => group.items);
  expect(local('启用电脑操作')).toEqual(['computerAccess']);
  expect(local('前台窗口')).toEqual(['computerTakeover']);
  expect(local('电脑操作')).toEqual(['computerAccess', 'computerTakeover']);

  for (const query of ['电脑操作', '仅后台', 'takeover']) {
    const rows = searchGroups({ scope: 'settings', query, project: '', theme: 'dark', chats: [], files: [], projects: [], cold: [] })
      .flatMap(group => group.rows);
    expect(rows.map(row => row.kind === 'settings' && [row.title, settingsDestination(row.setting)]))
      .toEqual([['电脑操作', 'computer']]);
  }
});

test('关闭时仍能阅读并选择四种接管策略，控制状态与已保存选择互不干扰', () => {
  const computer = { enabled: false, takeover: 'refuse' } as const;
  const html = renderToStaticMarkup(<>
    <ComputerControl item="computerAccess" computer={computer} change={() => {}} />
    <ComputerControl item="computerTakeover" computer={computer} change={() => {}} />
  </>);
  const radios: Array<[string | null, boolean, boolean]> = [];
  const switches: Array<[boolean, string | null]> = [];
  new HTMLRewriter().on('input[type=radio]', { element(el) {
    radios.push([el.getAttribute('value'), el.hasAttribute('checked'), el.hasAttribute('disabled')]);
  } }).on('input[role=switch]', { element(el) {
    switches.push([el.hasAttribute('checked'), el.getAttribute('aria-label')]);
  } }).transform(html);
  expect(switches).toEqual([[false, '启用电脑操作']]);
  expect(radios).toEqual([
    ['fallback', false, false], ['foreground', false, false], ['always', false, false], ['refuse', true, false],
  ]);
  expect(html).toContain('需要系统权限或操作确认时，仍由你决定');
  expect(html).toContain('不接管键鼠');
  expect(html).toContain('目标窗口已有焦点');
  expect(html).toContain('每次窗口或控件输入');
});

test('没有电脑操作偏好的配置默认保持关闭，预选后台优先', () => {
  const html = renderToStaticMarkup(<>
    <ComputerControl item="computerAccess" change={() => {}} />
    <ComputerControl item="computerTakeover" change={() => {}} />
  </>);
  const checked: Array<[string | null, string | null]> = [];
  new HTMLRewriter().on('input[checked]', { element(el) {
    checked.push([el.getAttribute('type'), el.getAttribute('aria-label')]);
  } }).transform(html);
  expect(checked).toEqual([['radio', '后台优先']]);
});
