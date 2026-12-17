import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { LoadingState } from '..';

test('默认以 inline 变体渲染无障碍状态与精确中文文案', () => {
  const html = renderToStaticMarkup(<LoadingState label="正在读取文件…" />);
  expect(html).toContain('role="status"');
  expect(html).toContain('aria-live="polite"');
  expect(html).toContain('data-loading-state="inline"');
  expect(html).toContain('正在读取文件…');
  expect(html).toContain('omp-loading');
  expect(html).toContain('omp-loading--inline');
});

test('渲染棱镜三色 linearGradient 旋转环且多实例渐变 ID 互不冲突', () => {
  const html = renderToStaticMarkup(
    <div>
      <LoadingState label="正在读取原生配置…" variant="panel" />
      <LoadingState label="正在绘制图表" variant="compact" />
    </div>,
  );
  expect(html).toContain('<svg');
  expect(html).toContain('aria-hidden="true"');
  expect(html).toContain('--prism-pink');
  expect(html).toContain('--prism-violet');
  expect(html).toContain('--prism-cyan');

  const ids = [...html.matchAll(/<linearGradient[^>]*id="([^"]+)"/g)].map((match) => match[1]);
  expect(ids).toHaveLength(2);
  expect(ids[0]).not.toBe(ids[1]);
  for (const id of ids) {
    expect(html).toContain(`url(#${id})`);
  }
});

test('支持 panel、compact 变体与自定义 className', () => {
  const panelHtml = renderToStaticMarkup(
    <LoadingState label="正在读取工作区 Git 改动…" variant="panel" className="custom-panel-slot" />,
  );
  expect(panelHtml).toContain('data-loading-state="panel"');
  expect(panelHtml).toContain('omp-loading--panel');
  expect(panelHtml).toContain('custom-panel-slot');
  expect(panelHtml).toContain('正在读取工作区 Git 改动…');

  const compactHtml = renderToStaticMarkup(
    <LoadingState label="正在读取…" variant="compact" className="tight-badge" />,
  );
  expect(compactHtml).toContain('data-loading-state="compact"');
  expect(compactHtml).toContain('omp-loading--compact');
  expect(compactHtml).toContain('tight-badge');
  expect(compactHtml).toContain('正在读取…');
});
