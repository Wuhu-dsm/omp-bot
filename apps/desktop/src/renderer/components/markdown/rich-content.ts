import { createMathPlugin } from '@streamdown/math';
import type { ExtraProps, StreamdownProps } from 'streamdown';

type Element = NonNullable<ExtraProps['node']>;
type Children = Element['children'];
interface Root {
  /** HTML 语法树根。 */ type: 'root';
  /** 供 Streamdown 转成 React 元素。 */ children: Children;
}
interface Document {
  /** KaTeX 诊断只用于选择回退，不呈现库的错误提示。 */ messages: unknown[];
  /** 当前解析块的 Markdown 原文。 */ toString(): string;
}

const math = createMathPlugin({ singleDollarTextMath: true });
// 锁定版工厂公开 unified 插件元组；沿用其 KaTeX 转换器，不另装一套解析器。
const [createKatex, options] = math.rehypePlugin as [
  (options: Record<string, unknown>) => (root: Root, file: Document) => void, Record<string, unknown>,
];
const katex = createKatex({ ...options, trust: false, strict: 'ignore', maxExpand: 256, maxSize: 40 });
const firstFence = /^(`{3,}|~{3,}|\${2,})/;
const lastFence = /^[ \t]*(?:>[ \t]*)*(`{3,}|~{3,}|\${2,})[ \t]*\r?$/;

function closedFence(source: string) {
  const beforeLastLine = source.lastIndexOf('\n');
  if (beforeLastLine < 0) return false;
  const open = firstFence.exec(source)?.[1];
  const close = lastFence.exec(source.slice(beforeLastLine + 1))?.[1];
  return open && close && open[0] === close[0] && close.length >= open.length;
}

function hasClass(node: Element, name: string) {
  return Array.isArray(node.properties.className) && node.properties.className.includes(name);
}

function transform(children: Children, file: Document, source: string) {
  for (let i = 0; i < children.length; i++) {
    const node = children[i];
    if (node?.type !== 'element') continue;
    const body = node.tagName === 'pre' ? node.children[0] : node;
    const display = body?.type === 'element' && hasClass(body, 'math-display');
    const inline = body?.type === 'element' && hasClass(body, 'math-inline');
    const diagram = node.tagName === 'pre' && body?.type === 'element' &&
      Array.isArray(body.properties.className) && body.properties.className.some(name =>
        typeof name === 'string' && name.toLowerCase() === 'language-mermaid');
    if (!display && !inline && !diagram) {
      transform(node.children, file, source);
      continue;
    }
    const raw = source.slice(node.position?.start.offset, node.position?.end.offset);
    if (diagram) {
      if (closedFence(raw)) node.properties.dataMdDiagramClosed = true;
      continue;
    }
    const root: Root = { type: 'root', children: [node] };
    const before = file.messages.length;
    const ready = raw.length <= 4096 && (!display || closedFence(raw));
    if (ready) katex(root, file);
    const rendered = ready && root.children[0] !== node && file.messages.length === before;
    children[i] = rendered
      ? { type: 'element', tagName: 'md-formula', properties: { dataMdFormula: display ? 'block' : 'inline' }, children: root.children }
      : { type: 'element', tagName: display ? 'div' : 'span', properties: { className: ['desktop-math-source'] },
        children: [{ type: 'text', value: raw }] };
  }
}

/** 流式仅绘制闭合语法；同一规则也保护冷读中断的围栏。 */
export const richContent: NonNullable<StreamdownProps['plugins']> = {
  math: { ...math, rehypePlugin: () => (root: Root, file: Document) => transform(root.children, file, file.toString()) },
};