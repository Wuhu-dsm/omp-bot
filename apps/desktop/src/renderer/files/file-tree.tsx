/** 工作区可展开文件树（VS Code Explorer 风格）：就地懒加载子目录，不再跳转下一级。 */
import { ChevronRight, ChevronsDownUp, Folder, FolderOpen, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { Desktop, WorkspaceEntry } from '../../shared/desktop';
import { fileInfo } from '../components/markdown/syntax';
import { Tooltip } from '../components/ui';
import { cn } from '../lib/cn';
import { FileMark } from '../stream/file-mark';
import {
  FILE_ICON_CLASS,
  FILE_TREE_CHEVRON_CLASS,
  FILE_TREE_HEAD_CLASS,
  FILE_TREE_PANE_CLASS,
  FILE_TREE_ROW_CLASS,
  FILE_TREE_ROW_SELECTED_CLASS,
  FILE_TREE_SCROLL_CLASS,
} from './styles';

interface FileTreeProps {
  /** 受限桌面客户端。 */ client: Desktop;
  /** 当前工作区根目录绝对路径。 */ cwd: string;
  /** 工作区展示名。 */ rootName: string;
  /** 当前选中的文件相对路径。 */ selectedPath?: string;
  /** 选中文件并打开预览。 */ onSelectFile(entry: WorkspaceEntry): void;
}

/** 递归渲染已展开目录节点与就地加载的子项。 */
export function FileTree({ client, cwd, rootName, selectedPath, onSelectFile }: FileTreeProps) {
  const [childrenByDir, setChildrenByDir] = useState<Record<string, WorkspaceEntry[]>>({});
  const [expandedDirs, setExpandedDirs] = useState<ReadonlySet<string>>(() => new Set());
  const [loadingDirs, setLoadingDirs] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState<string>();

  const loadDir = useCallback(async (dir: string) => {
    setLoadingDirs(prev => new Set(prev).add(dir));
    try {
      const items = await client.workspace.listEntries(cwd, dir);
      setChildrenByDir(prev => ({ ...prev, [dir]: items }));
      if (dir === '') setError(undefined);
    } catch {
      if (dir === '') setError('无法读取工作区目录');
    } finally {
      setLoadingDirs(prev => {
        const next = new Set(prev);
        next.delete(dir);
        return next;
      });
    }
  }, [client, cwd]);

  useEffect(() => {
    setChildrenByDir({});
    setExpandedDirs(new Set());
    setError(undefined);
    if (cwd) void loadDir('');
  }, [cwd, loadDir]);

  const toggleDir = (dirPath: string) => {
    const isExpanded = expandedDirs.has(dirPath);
    if (isExpanded) {
      setExpandedDirs(prev => {
        const next = new Set(prev);
        next.delete(dirPath);
        return next;
      });
      return;
    }
    setExpandedDirs(prev => new Set(prev).add(dirPath));
    if (!(dirPath in childrenByDir)) void loadDir(dirPath);
  };

  const refreshAll = () => {
    const dirsToReload = ['', ...expandedDirs];
    setChildrenByDir({});
    for (const dir of dirsToReload) void loadDir(dir);
  };

  const collapseAll = () => {
    setExpandedDirs(new Set());
  };

  function renderEntries(dir: string, depth: number): ReactNode {
    const entries = childrenByDir[dir];
    if (!entries) {
      if (loadingDirs.has(dir)) {
        return <div className="py-1 text-[11.5px] text-ink-muted" style={{ paddingLeft: depth * 14 + 22 }}>正在读取…</div>;
      }
      return null;
    }
    if (entries.length === 0) {
      return <div className="py-1 text-[11.5px] text-ink-muted" style={{ paddingLeft: depth * 14 + 22 }}>空目录</div>;
    }
    return entries.map(entry => {
      const isDir = entry.kind === 'dir';
      const isOpen = isDir && expandedDirs.has(entry.path);
      const isSelected = !isDir && selectedPath === entry.path;
      const language = isDir ? '' : fileInfo(entry.name).language;
      return <div key={entry.path} role="treeitem" aria-expanded={isDir ? isOpen : undefined} aria-selected={isSelected}>
        <button
          type="button"
          className={cn(FILE_TREE_ROW_CLASS, isSelected && FILE_TREE_ROW_SELECTED_CLASS)}
          style={{ paddingLeft: depth * 14 + 6 }}
          data-file-entry={entry.kind}
          data-file-path={entry.path}
          data-dir-expanded={isDir ? String(isOpen) : undefined}
          title={entry.path}
          onClick={() => (isDir ? toggleDir(entry.path) : onSelectFile(entry))}
        >
          {depth > 0 && Array.from({ length: depth }, (_, level) => (
            <span
              key={level}
              aria-hidden="true"
              className="pointer-events-none absolute top-0 bottom-0 w-px bg-hairline/70"
              style={{ left: level * 14 + 12 }}
            />
          ))}
          {isDir ? (
            <>
              <span className={cn(FILE_TREE_CHEVRON_CLASS, isOpen && 'rotate-90')} aria-hidden="true">
                <ChevronRight size={13} />
              </span>
              {isOpen
                ? <FolderOpen size={14} className="flex-none text-[var(--prism-violet,var(--ink-secondary))]" aria-hidden="true" />
                : <Folder size={14} className="flex-none text-ink-secondary" aria-hidden="true" />}
            </>
          ) : (
            <>
              <span className="w-3.5 flex-none" aria-hidden="true" />
              <FileMark language={language} />
            </>
          )}
          <span className="truncate flex-1 min-w-0">{entry.name}</span>
        </button>
        {isOpen && <div role="group">{renderEntries(entry.path, depth + 1)}</div>}
      </div>;
    });
  }

  return <div className={FILE_TREE_PANE_CLASS} data-file-tree-pane="" aria-label="工作区文件树">
    <div className={FILE_TREE_HEAD_CLASS}>
      <span className="truncate flex-1" title={cwd}>{rootName || '工作区'}</span>
      <Tooltip text="全部折叠">
        <button type="button" className={FILE_ICON_CLASS} aria-label="全部折叠目录" onClick={collapseAll}>
          <ChevronsDownUp size={13} aria-hidden="true" />
        </button>
      </Tooltip>
      <Tooltip text="刷新目录">
        <button type="button" className={FILE_ICON_CLASS} aria-label="刷新工作区文件树" onClick={refreshAll}>
          <RefreshCw size={12} aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
    <div className={FILE_TREE_SCROLL_CLASS} role="tree" aria-label={rootName || '当前工作区'}>
      {error ? <p className="m-2 text-[12px] text-status-error">{error}</p> : renderEntries('', 0)}
    </div>
  </div>;
}
