/** 验证概览面板的静态标题与隐藏卸载重置子分组契约。 */
import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SessionOverview } from '../index';

test('概览展开时使用静态「概览」标题且不含折叠按钮，隐藏时整块卸载', () => {
  const shown = renderToStaticMarkup(
    <SessionOverview shown trigger={{ current: null }} show={() => {}}>
      <details data-overview-agent-group="settled"><summary>已结束</summary></details>
    </SessionOverview>,
  );
  expect(shown).toContain('aria-label="概览"');
  expect(shown).toContain('<header class="overview-head">');
  expect(shown).toContain('<span>概览</span>');
  expect(shown).not.toContain('会话概览');
  expect(shown).not.toContain('overview-toggle');
  expect(shown).not.toContain('data-overview-toggle');
  expect(shown).not.toContain('overview-chevron');

  const hidden = renderToStaticMarkup(
    <SessionOverview shown={false} trigger={{ current: null }} show={() => {}}>
      <details open data-overview-agent-group="settled"><summary>已结束</summary></details>
    </SessionOverview>,
  );
  expect(hidden).toBe('');
});
