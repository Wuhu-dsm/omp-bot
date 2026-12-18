/** 在 Markdown 解析后标记本地路径，不触碰围栏、远程链接和回复原文。 */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Chat } from '../../model';
import type { ExtraProps } from 'streamdown';
import { fileReference, plainReferences, protocolReference, type FileReference } from '@omp-bot/protocol';
import { useWorkbench } from '../../store';
import { FileMark } from '../../stream/file-mark';
import { openFilePreview, usePreviewRoute } from '../../stream/preview-origin';
import { Tooltip } from '../ui';
import { MD_FILE_LINK } from './styles';
import { fileInfo } from './syntax';

type Element = NonNullable<ExtraProps['node']>;
type Children = Element['children'];

// 保留原始节点。未核验的路径不截短，也不丢失行内代码或显式链接的标签。
function candidate(ref: FileReference, children: Children, named = false): Element {
  return { type: 'element', tagName: 'button', children,
    properties: { value: ref.path, dataLine: ref.start, dataLast: ref.end, dataNamed: named } };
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
        if (ref) children[i] = candidate(ref, link ? node.children : [node], link);
      } else markFiles(node);
    } else if (node.type === 'text') {
      let start = 0;
      let parts: Children | undefined;
      for (const match of plainReferences(node.value)) {
        parts ??= [];
        if (match.index > start) parts.push({ type: 'text', value: node.value.slice(start, match.index) });
        parts.push(candidate(match.ref, [{ type: 'text', value: node.value.slice(match.index, match.index + match.length) }]));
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

interface FileBatch {
  /** 打开预览的会话。 */ chatId: string;
  /** 主进程登记文件的会话。 */ route: string;
  /** 合并可见的候选，返回该批中所有已确认文件。 */ check(path: string): Promise<Set<string>>;
}

/** 同一次渲染的候选共用一次 IPC，不扫描代码围栏或未挂载的历史。 */
function fileBatch(chatId: string, route: string): FileBatch {
  const pending = new Set<string>();
  let result: Promise<Set<string>>;
  function check(path: string) {
    if (!pending.size) {
      result = Promise.resolve().then(async () => {
        const paths = [...pending];
        pending.clear();
        return new Set(await useWorkbench.getState().client.workspace.existingFiles(route, paths));
      });
    }
    pending.add(path);
    return result;
  }
  return { chatId, route, check };
}

const FileSession = createContext<FileBatch | null>(null);

/** 会话切换隔离查询，轮次起止时复核可见引用，增量更新不重查已有节点。 */
export function FileLinkSession({ chat, children }: {
  /** 当前工作区的会话。 */ chat: Chat;
  /** 当前会话的正文、右侧预览及工具面板。 */ children: ReactNode;
}) {
  const route = usePreviewRoute(chat.id);
  const batch = useMemo(() => fileBatch(chat.id, route), [chat.id, route, chat.running, chat.path]);
  return <FileSession.Provider value={batch}>{children}</FileSession.Provider>;
}

/** 只有本次会话的检查结果可以把原文升级为文件入口。 */
export function MarkdownFile({ node, children }: ExtraProps & { /** 原文或链接标签。 */ children?: ReactNode }) {
  const batch = useContext(FileSession);
  const path = String(node!.properties.value);
  const [available, setAvailable] = useState<{ path: string; route: string }>();
  useEffect(() => {
    if (!batch) return;
    let active = true;
    const update = (files?: Set<string>) => {
      if (active) setAvailable(files?.has(path) ? { path, route: batch.route } : undefined);
    };
    void batch.check(path).then(update, () => update());
    return () => { active = false; };
  }, [batch, path]);
  const selected = useWorkbench(s => s.preview?.snapshot.path === path && !('text' in s.preview.snapshot));
  if (!batch || available?.path !== path || available.route !== batch.route) return <>{children}</>;
  const { dataLine, dataLast, dataNamed } = node!.properties;
  const line = typeof dataLine === 'number' ? dataLine : undefined;
  const last = typeof dataLast === 'number' ? dataLast : undefined;
  const protocol = protocolReference(path);
  const info = fileInfo(protocol ? protocol.target : path);
  const language = info.language || (protocol && protocol.scheme !== 'local' ? 'md' : '');
  const label = line ? `${info.name}:${line}${last ? `–${last}` : ''}` : info.name;
  const customLabel = dataNamed && children && !(typeof children === 'string' && protocolReference(children.trim()));
  const accessible = customLabel && typeof children === 'string' ? children : label;
  return <Tooltip text={path}>
    <button type="button" className={MD_FILE_LINK} aria-label={`预览 ${accessible}`}
      aria-current={selected || undefined} onClick={event => {
        openFilePreview({ chatId: batch.chatId, snapshot: { path, start: line, end: last }, diff: false }, event.currentTarget);
      }}>
      <FileMark language={language} /><span>{customLabel ? children : label}</span>
    </button>
  </Tooltip>;
}
