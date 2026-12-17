/** 验证底部状态栏不再渲染右侧的发送快捷键与插话/排队模式文案。 */
import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import { Statusbar } from '../statusbar';
import { bootShellWorkbench } from './boot';

beforeAll(bootShellWorkbench);

test('底部状态栏不再显示 Enter 发送 · 插话模式/排队模式 文案及右侧按钮', () => {
  const html = renderToStaticMarkup(<SystemUI theme="dark"><Statusbar onOpenUsage={() => {}} /></SystemUI>);
  expect(html).toContain('id="statusBar"');
  expect(html).toMatch(/class="[^"]*\bm2-sb-left\b[^"]*"/);
  expect(html).not.toContain('sbSendModeText');
  expect(html).not.toContain('sbSendModeBtn');
  expect(html).not.toContain('插话模式');
  expect(html).not.toContain('排队模式');
  expect(html).not.toContain('m2-sb-right');
});
