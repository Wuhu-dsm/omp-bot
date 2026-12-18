/** 右侧文件标签视图：左侧可展开工作区文件树 + 右侧 VS Code 风格多格式文件预览。 */
import { Folder, Maximize2, Minimize2, X } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import type { WorkspaceEntry, WorkspaceText } from '../../shared/desktop';
import { Tooltip } from '../components/ui';
import type { Chat } from '../model';
import { useWorkbench } from '../store';
import { FileTree } from './file-tree';
import { FileViewer } from './file-viewer';
import { FILE_BODY_CLASS, FILE_DRAWER_CLASS, FILE_HEADER_CLASS, FILE_ICON_CLASS } from './styles';

/** 嵌入统一右侧抽屉的工作区文件浏览与预览标签页。 */
export function FilesTabPane({ chat }: { /** 当前会话，目录取自其工作区。 */ chat: Chat }) {
  const client = useWorkbench(state => state.client);
  const [treeOpen, setTreeOpen] = useState(true);
  const [selectedPath, setSelectedPath] = useState<string>();
  const [fileData, setFileData] = useState<WorkspaceText>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const ticketRef = useRef(0);

  const openFile = useCallback(async (entry: WorkspaceEntry) => {
    const ticket = ++ticketRef.current;
    setSelectedPath(entry.path);
    setFileData(undefined);
    setError(undefined);
    setLoading(true);
    try {
      const result = await client.workspace.readEntry(chat.cwd, entry.path);
      if (ticket !== ticketRef.current) return;
      setFileData(result);
    } catch {
      if (ticket !== ticketRef.current) return;
      setError('无法读取该文件，请检查路径与权限');
    } finally {
      if (ticket === ticketRef.current) setLoading(false);
    }
  }, [chat.cwd, client]);

  return <div className={FILE_BODY_CLASS} data-files-drawer="" aria-label="工作区文件">
    {treeOpen && (
      <FileTree
        client={client}
        cwd={chat.cwd}
        rootName={chat.name || '工作区'}
        selectedPath={selectedPath}
        onSelectFile={entry => void openFile(entry)}
      />
    )}
    <FileViewer
      path={selectedPath}
      data={fileData}
      loading={loading}
      error={error}
      treeOpen={treeOpen}
      onToggleTree={() => setTreeOpen(prev => !prev)}
    />
  </div>;
}

interface FilesDrawerProps {
  /** 当前会话，目录取自其工作区。 */ chat: Chat;
  /** 是否通栏。 */ expanded: boolean;
  /** 切换通栏。 */ onExpand(value: boolean): void;
  /** 收起抽屉。 */ onClose(): void;
}

/** 兼容旧独立调用入口：保留外层抽屉壳并复用 FilesTabPane。 */
export function FilesDrawer({ chat, expanded, onExpand, onClose }: FilesDrawerProps) {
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
    <FilesTabPane chat={chat} />
  </aside>;
}
