/** 右侧文件抽屉：浏览当前工作区目录并预览文本。 */
import { ChevronRight, File, Folder, Maximize2, Minimize2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { WorkspaceEntry } from '../../shared/desktop';
import { Tooltip } from '../components/ui';
import { cn } from '../lib/cn';
import type { Chat } from '../model';
import { useWorkbench } from '../store';
import {
  FILE_BODY_CLASS, FILE_DRAWER_CLASS, FILE_EMPTY_CLASS, FILE_HEADER_CLASS, FILE_ICON_CLASS,
  FILE_ROW_CLASS, FILE_TEXT_CLASS, FILE_TREE_CLASS,
} from './styles';

interface FilesDrawerProps {
  /** 当前会话，目录取自其工作区。 */ chat: Chat;
  /** 是否通栏。 */ expanded: boolean;
  /** 切换通栏。 */ onExpand(value: boolean): void;
  /** 收起抽屉。 */ onClose(): void;
}

/** 打开当前工作区文件树；没有选中文件时只提示从列表打开。 */
export function FilesDrawer({ chat, expanded, onExpand, onClose }: FilesDrawerProps) {
  const client = useWorkbench(state => state.client);
  const [dir, setDir] = useState('');
  const [entries, setEntries] = useState<WorkspaceEntry[]>([]);
  const [selected, setSelected] = useState<string>();
  const [text, setText] = useState<string>();
  const [note, setNote] = useState('正在读取工作区…');

  useEffect(() => {
    let live = true;
    setNote('正在读取工作区…');
    void client.workspace.listEntries(chat.cwd, dir).then(items => {
      if (!live) return;
      setEntries(items);
      setNote(items.length ? '' : '此目录是空的');
    }, () => { if (live) setNote('无法读取该目录'); });
    return () => { live = false; };
  }, [client, chat.cwd, dir]);

  async function openFile(entry: WorkspaceEntry) {
    setSelected(entry.path);
    setText(undefined);
    setNote('正在读取…');
    try {
      const result = await client.workspace.readEntry(chat.cwd, entry.path);
      setText(result.text);
      setNote(result.binary ? '此文件无法以文本预览' : '');
    } catch {
      setNote('无法读取该文件');
    }
  }

  const parent = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '';

  return <aside className={FILE_DRAWER_CLASS} aria-label="工作区文件" data-files-drawer="" data-expanded={expanded || undefined}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      if (expanded) onExpand(false);
      else onClose();
    }}>
    <header className={FILE_HEADER_CLASS}>
      <Folder size={16} aria-hidden="true" />
      <h2 tabIndex={-1}>文件</h2>
      <Tooltip text={expanded ? '还原文件' : '放大文件'}>
        <button type="button" className={FILE_ICON_CLASS} aria-label={expanded ? '还原文件' : '放大文件'} onClick={() => onExpand(!expanded)}>
          {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </Tooltip>
      <Tooltip text="收起文件">
        <button type="button" className={FILE_ICON_CLASS} aria-label="收起文件" onClick={onClose}><X size={16} /></button>
      </Tooltip>
    </header>
    <div className={FILE_BODY_CLASS}>
      <div className={FILE_TEXT_CLASS}>
        {text !== undefined ? <pre>{text}</pre> : <p className={FILE_EMPTY_CLASS}>{note || '打开文件'}</p>}
      </div>
      <div className={FILE_TREE_CLASS} aria-label="当前工作区">
        <p title={chat.cwd}>{chat.name || '工作区'}</p>
        {dir && <button type="button" className={FILE_ROW_CLASS} onClick={() => setDir(parent)}>返回上级</button>}
        {entries.map(entry => <button type="button" key={entry.path} className={cn(FILE_ROW_CLASS, selected === entry.path && 'bg-selected')}
          data-file-entry={entry.kind} aria-pressed={selected === entry.path} title={entry.path}
          onClick={() => entry.kind === 'dir' ? setDir(entry.path) : void openFile(entry)}>
          {entry.kind === 'dir' ? <Folder size={14} /> : <File size={14} />}
          <span>{entry.name}</span>
          {entry.kind === 'dir' && <ChevronRight size={12} />}
        </button>)}
      </div>
    </div>
  </aside>;
}