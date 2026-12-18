/** 验证 VS Code 风格文件预览器对代码、Markdown、CSV 表格与图片的格式化渲染。 */
import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import { FileViewer } from '../file-viewer';

function renderViewer(props: Parameters<typeof FileViewer>[0]) {
  return renderToStaticMarkup(<SystemUI theme="dark"><FileViewer {...props} /></SystemUI>);
}

describe('FileViewer VS Code 风格多格式预览', () => {
  test('TypeScript 代码渲染带行号槽与语言徽标的代码视图', () => {
    const html = renderViewer({
      path: 'src/index.ts',
      data: { kind: 'text', text: 'export const x = 1;\nconsole.log(x);\n', size: 36 },
      loading: false,
      treeOpen: true,
      onToggleTree: () => {},
    });
    expect(html).toContain('data-file-code-preview=""');
    expect(html).toContain('TypeScript');
    expect(html).toContain('2 行');
    expect(html).toContain('pv-line');
  });

  test('Markdown 文件默认富文本预览并提供预览/源码切换', () => {
    const html = renderViewer({
      path: 'docs/README.md',
      data: { kind: 'text', text: '# 项目标题\n\n- 要点一\n', size: 24 },
      loading: false,
      treeOpen: true,
      onToggleTree: () => {},
    });
    expect(html).toContain('data-file-markdown-preview=""');
    expect(html).toContain('data-viewer-mode="preview"');
    expect(html).toContain('data-viewer-mode="source"');
    expect(html).toContain('Markdown');
  });

  test('CSV 文件默认渲染表格并提供表格/源码切换', () => {
    const html = renderViewer({
      path: 'data/metrics.csv',
      data: { kind: 'text', text: '名称,数值\n延迟,12ms\n', size: 22 },
      loading: false,
      treeOpen: true,
      onToggleTree: () => {},
    });
    expect(html).toContain('data-file-table-preview=""');
    expect(html).toContain('<th>名称</th>');
    expect(html).toContain('<td>12ms</td>');
  });

  test('图片与二进制文件渲染对应画布或清晰元信息卡', () => {
    const imgHtml = renderViewer({
      path: 'assets/logo.png',
      data: { kind: 'image', src: 'data:image/png;base64,AAAA', size: 128 },
      loading: false,
      treeOpen: true,
      onToggleTree: () => {},
    });
    expect(imgHtml).toContain('data-file-media="image"');
    expect(imgHtml).toContain('src="data:image/png;base64,AAAA"');

    const binHtml = renderViewer({
      path: 'assets/data.bin',
      data: { kind: 'binary', binary: true, size: 512 },
      loading: false,
      treeOpen: true,
      onToggleTree: () => {},
    });
    expect(binHtml).toContain('二进制文件暂不支持文本预览');
  });
});
