/** 图片只在实际展示时加载。普通读取结果不添加行号，不将摘要当作文件正文。 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EvalImageScope } from '../../shared/desktop';
import { LoadingState } from '../components/ui';
import type { Snapshot } from '../model';
import { useWorkbench } from '../store';
import { cn } from '../lib/cn';
import {
  PV_EMPTY_CLASS,
  PV_IMAGE_CLASS,
  PV_READ_IMAGE_CLASS,
  PV_READ_TARGETS_CLASS,
  PV_READ_TEXT_CLASS,
  PV_RESULT_CLASS,
  PV_RESULT_WRAP_CLASS,
} from './preview.styles';

/** 离开会话后忽略迟到的响应；Eval 的原始分支仍须使用同次调用授权。 */
export function useSnapshotImage(reference: string, scope?: EvalImageScope) {
  const owner = scope?.session;
  const callId = scope?.callId;
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    let active = true;
    const { client: { cold }, chats } = useWorkbench.getState();
    async function load() {
      if (!owner || !callId) return cold.readImage(reference);
      const chat = chats.find(value => value.id === owner);
      const parent = chat?.fork?.sourcePath ?? (chat?.source && chats.find(value => value.id === chat.source)?.path);
      const session = chat?.path ?? parent ?? owner;
      const current = await cold.readImage(reference, { session, callId });
      return active && current === null && parent && parent !== session
        ? cold.readImage(reference, { session: parent, callId }) : current;
    }
    void load().then(url => {
      if (active) setSrc(url);
    }, () => { if (active) setSrc(null); });
    return () => { active = false; };
  }, [reference, owner, callId]);
  return { src, onError: () => setSrc(null) };
}

function ImageContent({ reference, name }: {
  /** 已登记的图片快照引用。 */ reference: string;
  /** 图片文件名。 */ name: string;
}) {
  const { src, onError } = useSnapshotImage(reference);
  if (src) return <img alt={name} src={src} draggable={false} onError={onError} />;
  return src === null
    ? <p className={PV_EMPTY_CLASS} role="status">图片快照不可用</p>
    : <LoadingState variant="panel" className={PV_EMPTY_CLASS} label="正在加载图片…" />;
}

/** 复用文件预览的定位、布局、全屏和关闭操作。 */
export function ReadResult({ snapshot, text, name, wrap }: {
  /** 本次读取的真实返回值。 */ snapshot: Snapshot;
  /** 可展示并复制的同一份返回文本。 */ text: string;
  /** 文件名。 */ name: string;
  /** 长行自动换行。 */ wrap: boolean;
}) {
  const region = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { region.current?.scrollTo(0, 0); }, [snapshot]);
  const targets = snapshot.read?.targets;
  const hasText = Boolean(text.trim());
  const loadedImage = snapshot.imageSrc ?? snapshot.generatedSrc;
  const image = snapshot.image && !snapshot.failed ? loadedImage
    ? <img alt={name} src={loadedImage} draggable={false} />
    : <ImageContent key={snapshot.image.ref} reference={snapshot.image.ref} name={name} />
    : undefined;
  const imageOnly = Boolean(image && !hasText);
  return <div ref={region} className={cn(PV_RESULT_CLASS, imageOnly ? PV_IMAGE_CLASS : wrap && PV_RESULT_WRAP_CLASS)}
    tabIndex={0} role="region" aria-label={imageOnly ? '图片预览' : `${name} 读取结果`}>
    {targets?.length ? <div className={PV_READ_TARGETS_CLASS}>
      <strong>本次请求的目标</strong>
      <ol>{targets.map((target, index) => <li key={index}>{target}</li>)}</ol>
      <strong>合并返回</strong>
    </div> : null}
    {!imageOnly && (hasText ? <pre className={PV_READ_TEXT_CLASS}>{text}</pre>
      : <p className={PV_EMPTY_CLASS}>{snapshot.failed ? '未返回错误详情' : snapshot.read?.result === 'empty' ? '空文件' : '没有可预览的内容'}</p>)}
    {imageOnly ? image : image && <div className={PV_READ_IMAGE_CLASS}>{image}</div>}
  </div>;
}
