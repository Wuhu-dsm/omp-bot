/** 在 Markdown 解析后标记本地路径，不触碰围栏、远程链接和回复原文。 */
import type { ExtraProps } from 'streamdown';
import { fileReference, plainReferences, type FileReference } from '../../../shared/file-reference';
import { useWorkbench } from '../../store';
import { FileMark } from '../../stream/file-mark';
import { openFilePreview } from '../../stream/preview-origin';
import { Tooltip } from '../ui';
import { fileInfo } from './syntax';

type Element = NonNullable<ExtraProps['node']>;
type Children = Element['children'];

function button(ref: FileReference): Element {
  return { type: 'element', tagName: 'button', properties: { value: ref.path, dataLine: ref.start, dataLast: ref.end }, children: [] };
}

function markFiles(parent: Pick<Element, 'children'>) {
  const children = parent.children;
  for (let i = 0; i < children.length; i++) {
    const node = children[i];
    if (node.type === 'element') {
      if (node.tagName === 'pre') continue;
      if (node.tagName === 'code' || node.tagName === 'a') {
        const link = node.tagName === 'a';
        const first = node.children[0];
        const raw = link ? node.properties.href : first?.type === 'text' ? first.value : undefined;
        const ref = typeof raw === 'string' && fileReference(raw, link);
        if (ref) children[i] = button(ref);
      } else markFiles(node);
    } else if (node.type === 'text') {
      let start = 0;
      let parts: Children | undefined;
      for (const match of plainReferences(node.value)) {
        parts ??= [];
        if (match.index > start) parts.push({ type: 'text', value: node.value.slice(start, match.index) });
        parts.push(button(match.ref));
        start = match.index + match.length;
      }
      if (!parts) continue;
      if (start < node.value.length) parts.push({ type: 'text', value: node.value.slice(start) });
      children.splice(i, 1, ...parts);
      i += parts.length - 1;
    }
  }
}

/** Streamdown 的静态和增量渲染共享同一个解析器。 */
export function localFileLinks() { return markFiles; }

/** 只在用户点击后建立本次预览的身份，重复打开时重新读取磁盘。 */
export function MarkdownFile({ node }: ExtraProps) {
  const path = String(node!.properties.value);
  const { dataLine, dataLast } = node!.properties;
  const line = typeof dataLine === 'number' ? dataLine : undefined;
  const last = typeof dataLast === 'number' ? dataLast : undefined;
  const { name, language } = fileInfo(path);
  const label = line ? `${name}:${line}${last ? `–${last}` : ''}` : name;
  const selected = useWorkbench(s => s.preview?.snapshot.path === path && !('text' in s.preview.snapshot));
  return <Tooltip text={path}>
    <button type="button" className="md-file-link" aria-label={`预览 ${label}`} aria-current={selected || undefined}
      onClick={event => {
        const chatId = useWorkbench.getState().active;
        if (chatId) openFilePreview({ chatId, snapshot: { path, start: line, end: last }, diff: false }, event.currentTarget);
      }}>
      <FileMark language={language} /><span>{label}</span>
    </button>
  </Tooltip>;
}
