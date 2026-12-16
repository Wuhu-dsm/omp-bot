/** 图片只在实际展示时加载。普通读取结果不添加行号，不将摘要当作文件正文。 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Snapshot } from '../model';
import { useWorkbench } from '../store';

/** 读取和生成图片共用内容引用；离开会话后忽略迟到的响应。 */
export function useSnapshotImage(reference: string) {
  const cold = useWorkbench(s => s.client.cold);
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    let active = true;
    void cold.readImage(reference).then(url => {
      if (active) setSrc(url);
    }, () => { if (active) setSrc(null); });
    return () => { active = false; };
  }, [cold, reference]);
  return { src, onError: () => setSrc(null) };
}

function ImageContent({ reference, name }: {
  /** 已登记的图片快照引用。 */ reference: string;
  /** 图片文件名。 */ name: string;
}) {
  const { src, onError } = useSnapshotImage(reference);
  if (src) return <img alt={name} src={src} draggable={false} onError={onError} />;
  return <p className="desktop-preview-empty" role="status">{src === null ? '图片快照不可用' : '正在加载图片…'}</p>;
}

/** 复用文件预览的定位、布局、全屏和关闭操作。 */
export function ReadResult({ snapshot, name, wrap }: {
  /** 本次读取的真实返回值。 */ snapshot: Snapshot;
  /** 文件名。 */ name: string;
  /** 长行自动换行。 */ wrap: boolean;
}) {
  const text = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => { text.current?.scrollTo(0, 0); }, [snapshot]);
  if (snapshot.image) return <div className="pv-result pv-image" tabIndex={0} role="region" aria-label="图片预览">
    {snapshot.generatedSrc ? <img alt={name} src={snapshot.generatedSrc} draggable={false} />
      : <ImageContent key={snapshot.image.ref} reference={snapshot.image.ref} name={name} />}
  </div>;
  return <pre ref={text} className={`pv-result${wrap ? ' pv-wrap' : ''}`} tabIndex={0} aria-label={`${name} 读取结果`}>
    {snapshot.text || <span className="desktop-preview-empty">没有可预览的内容</span>}
  </pre>;
}
