/** 正文文件按点击读取，离开后丢弃迟到结果。历史工具快照不经过磁盘读取分支。 */
import { useEffect, useMemo, useState } from 'react';
import { File, FileWarning } from 'lucide-react';
import type { FileTarget, LocalFile } from '../../shared/local-file';
import { LoadingState } from '../components/ui';
import type { Preview, Snapshot } from '../model';
import { useWorkbench } from '../store';
import { usePreviewRoute } from './preview-origin';
import { cn } from '../lib/cn';
import {
  PV_EMPTY_CLASS,
  PV_FILE_INFO_CLASS,
  PV_IMAGE_CLASS,
  PV_RESULT_CLASS,
  PV_WEB_CLASS,
} from './preview.styles';

/** 以来源对象而非文件名区分每次点击，包括重新打开同一路径。 */
export function usePreviewContent({ chatId, snapshot: source }: Preview) {
  const workspace = useWorkbench(s => s.client.workspace);
  const route = usePreviewRoute(chatId);
  const target = useMemo(() => ({ chatId: route, path: source.path }), [route, source]);
  const [loaded, setLoaded] = useState<{ target: FileTarget; file: LocalFile | null }>();
  const local = !('text' in source);
  useEffect(() => {
    if (!local) return;
    let active = true;
    void workspace.previewFile(target).then(file => {
      if (active) setLoaded({ target, file });
    }, () => { if (active) setLoaded({ target, file: null }); });
    return () => { active = false; };
  }, [workspace, target, local]);
  const file = loaded?.target === target ? loaded.file : undefined;
  const snapshot = useMemo<Snapshot | undefined>(() => {
    if ('text' in source) return source;
    if (file?.kind === 'text') return { ...source, path: file.path, text: file.text };
  }, [file, source]);
  return { target, local, file, snapshot };
}

/** 切换源码时保留已运行页面；关闭、切换文件时撤销旧地址。 */
export function WebPage({ html, target, hidden }: {
  /** 完整网页源码。 */ html: string;
  /** 只有当前文件可以加载同目录资源。 */ target?: FileTarget;
  /** 源码模式不销毁网页的交互进度。 */ hidden: boolean;
}) {
  const workspace = useWorkbench(s => s.client.workspace);
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    let active = true;
    const page = workspace.mountPage(html, target);
    void page.then(value => { if (active) setUrl(value); }, () => { if (active) setUrl(null); });
    return () => {
      active = false;
      void page.then(value => workspace.releasePage(value), () => undefined);
    };
  }, [workspace, html, target]);
  if (!url) return hidden ? null : url === null
    ? <p className={PV_EMPTY_CLASS} role="status">无法载入网页，请切换到源码查看</p>
    : <LoadingState variant="panel" className={PV_EMPTY_CLASS} label="正在载入网页…" />;
  return <iframe hidden={hidden} title="网页预览" className={PV_WEB_CLASS} sandbox="allow-scripts" referrerPolicy="no-referrer" src={url} />;
}

/** 展示真实媒体，无法内嵌的格式仍可查看文件名、大小和浏览器入口。 */
export function LocalContent({ file, name }: {
  /** 未完成、读取失败或已知的磁盘内容。 */ file?: LocalFile | null;
  /** 文件名。 */ name: string;
}) {
  const [failed, setFailed] = useState(false);
  const onError = () => setFailed(true);
  if (file && !failed) {
    if (file.kind === 'image') return <div className={cn(PV_RESULT_CLASS, PV_IMAGE_CLASS)} role="region" aria-label="图片预览">
      <img src={file.src} alt={name} draggable={false} onError={onError} />
    </div>;
    if (file.kind === 'audio' || file.kind === 'video') {
      const Media = file.kind;
      return <div className={cn(PV_RESULT_CLASS, PV_IMAGE_CLASS)}><Media controls preload="metadata" src={file.src} onError={onError} /></div>;
    }
  }
  if (file === undefined) {
    return <div className={PV_FILE_INFO_CLASS}>
      <File size={28} /><strong>{name}</strong>
      <LoadingState variant="inline" label="正在读取文件…" />
    </div>;
  }
  const status = file === null ? '无法读取文件，请检查路径和访问权限'
    : file.kind === 'large' ? '文件较大，无法在此完整预览' : '暂不支持预览此格式';
  return <div className={PV_FILE_INFO_CLASS} role="status">
    {file === null ? <FileWarning size={28} /> : <File size={28} />}<strong>{name}</strong>
    {file && <span>{file.size.toLocaleString('zh-CN')} 字节</span>}<span>{status}</span>
  </div>;
}
