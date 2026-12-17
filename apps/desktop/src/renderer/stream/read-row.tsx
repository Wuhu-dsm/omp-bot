/** 一条读取调用对应一个预览按钮；请求中和未完成的记录没有预览能力。 */
import { useMemo, type ReactNode } from 'react';
import { CircleAlert, Database, FileArchive, FileAudio, FileImage, Files, FileText, FileVideo, Folder, GitMerge, Globe, Link } from 'lucide-react';
import type { Snapshot, Tool } from '../model';
import { useWorkbench } from '../store';
import { fileInfo } from '../components/markdown/syntax';
import { Tooltip } from '../components/ui';
import { FileMark } from './file-mark';
import { openFilePreview } from './preview-origin';
import { readLabel, type ReadLabel } from './read-label';
import type { ToolRowStatus } from './tool-data';
import { ToolTarget } from './tool-target';

function readIcon({ result, source }: ReadLabel) {
  switch (result) {
    case 'error': return CircleAlert;
    case 'directory': return Folder;
    case 'batch': return Files;
    case 'conflicts': return GitMerge;
    case 'page': case 'html': return Globe;
    case 'tables': case 'query': return Database;
    case 'archive': case 'member': return FileArchive;
    case 'document': case 'cells': return FileText;
    case 'image': case 'imageInfo': case 'answer': case 'screenshot': return FileImage;
    case 'audio': return FileAudio;
    case 'video': case 'frame': return FileVideo;
    default:
      switch (source) {
        case 'web': return Globe;
        case 'directory': return Folder;
        case 'archive': return FileArchive;
        case 'database': return Database;
        case 'batch': return Files;
        case 'file': case undefined: return;
        default: return Link;
      }
  }
}

/** 预览接收对应调用的只读数据，不使用显示名生成文件授权。 */
export function ReadRow({ chatId, tool, status, shortName, badge }: {
  /** 所属会话。 */ chatId: string;
  /** 当次调用。 */ tool: Tool;
  /** 同时考虑了轮次是否仍活跃的行状态。 */ status: ToolRowStatus;
  /** 用于区别同名文件的短身份。 */ shortName?: string;
  /** 若该调用关联待处理审批，在行尾呈现联动徽标。 */ badge?: ReactNode;
}) {
  const label = readLabel(tool, status, shortName);
  const read = tool.read ?? tool.snapshot?.read;
  const fallback = useMemo<Snapshot | undefined>(() => status === 'error' && !tool.snapshot ? {
    path: label.target, read, result: true, failed: true, text: tool.output,
  } : undefined, [status, tool.snapshot, label.target, read, tool.output]);
  const snapshot = tool.snapshot ?? fallback;
  const canPreview = !!snapshot && (status === 'done' || status === 'error');
  const current = useWorkbench(s => !!snapshot && s.preview?.snapshot === snapshot && s.preview.chatId === chatId && !s.preview.diff);
  const Mark = readIcon(label);
  const language = Mark ? undefined : fileInfo(label.target).language;
  // 旧记录没有来源字段，仅凭当次文件快照区分文件和普通返回文本。
  const source = label.source ?? (snapshot && (!snapshot.result || snapshot.image || snapshot.rangeIssue) ? 'file' : undefined);

  const icon = Mark ? <Mark className="tool-mark" size={16} aria-hidden="true" /> : <FileMark language={language ?? ''} />;

  return <div className="tool-file-row">
    <Tooltip text={label.description}>
      <button type="button" className="tool-file tool-read" data-source={source} data-language={language} aria-label={label.description}
        aria-current={current || undefined} aria-disabled={!canPreview || undefined}
        onClick={event => { if (canPreview) openFilePreview({ chatId, snapshot, diff: false }, event.currentTarget); }}>
        {label.name ? <>
          {label.before && <span className="tool-verb">{label.before}</span>}
          {icon}
          <ToolTarget name={label.name} />
          {label.after && <span className="tool-range">{label.after}</span>}
        </> : <>
          {icon}
          {label.before && <span className="tool-verb">{label.before}</span>}
          {label.after && <span className="tool-range">{label.after}</span>}
        </>}
      </button>
    </Tooltip>
    <span className="tool-activity" aria-hidden="true" />
    {badge}
  </div>;
}