/** 用户手动发出的命令与附件不属于模型工具调用。 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Check, ChevronRight, CircleAlert, File, Film, Folder, Image, LockKeyhole,
  Maximize2, MessageSquare, Minimize2, Music, Square, Terminal, Text, X,
} from 'lucide-react';
import type { InputReceipt, LocalShellFact, TurnSettlement, UserEntryTarget } from '@omp-bot/protocol';
import type { Desktop } from '../../shared/desktop';
import type { PendingInput } from '../model';
import { CopyButton } from '../components/markdown/copy';
import { Dialog, LoadingState } from '../components/ui';
import { cn } from '../lib/cn';
import { useWorkbench } from '../store';
import { usePreviewRoute } from './preview-origin';
import { inputReceipts } from '../runtime/pending-inputs';
import {
  INPUT_DIALOG_ACTIONS,
  INPUT_DIALOG_BODY,
  INPUT_DIALOG_BODY_ZOOMED,
  INPUT_DIALOG_BTN,
  INPUT_DIALOG_CONTENT,
  INPUT_DIALOG_HEAD,
  INPUT_DIALOG_SCRIM,
  INPUT_DIALOG_TITLE,
  INPUT_META,
  INPUT_THUMB_IMG,
  INPUT_THUMB_WRAP,
  LOCAL_RUN_CARD,
  SENT_ASSETS,
} from './records.styles';
import { elapsed } from './tool-data';

const outcomes = { running: '运行中', succeeded: '已完成', failed: '执行失败', stopped: '已停止' };
const kinds = { image: Image, video: Film, audio: Music, file: File, folder: Folder, paste: Text };
const modes = { original: '原生媒体', preview: '媒体预览', reference: '仅发送引用', inline: '随正文发送' };
const maxCachedImages = 64;

const imageCache = new Map<string, string>();
const imagePending = new Map<string, Promise<string | null>>();

function cacheKey(chatId: string, ref: string): string {
  return `${chatId}\0${ref}`;
}

/** 清空已发送图片缩略图内存缓存（供测试与重置使用）。 */
export function clearInputImageCache(): void {
  imageCache.clear();
  imagePending.clear();
}

/** 通过主进程 previewFile 读取并缓存会话内已发送图片，避免滚动重挂时反复拉取与闪烁。 */
export function loadInputImagePreview(
  chatId: string,
  ref: string,
  previewFile?: Desktop['workspace']['previewFile'],
): Promise<string | null> {
  if (!chatId || !ref) return Promise.resolve(null);
  const key = cacheKey(chatId, ref);
  const cached = imageCache.get(key);
  if (cached) return Promise.resolve(cached);
  const inflight = imagePending.get(key);
  if (inflight) return inflight;
  if (!previewFile) return Promise.resolve(null);
  const request = previewFile({ chatId, path: ref }).then(file => {
    if (file?.kind !== 'image' || !file.src) return null;
    if (imageCache.size >= maxCachedImages) {
      const oldest = imageCache.keys().next().value;
      if (oldest !== undefined) imageCache.delete(oldest);
    }
    imageCache.set(key, file.src);
    return file.src;
  }, () => null).finally(() => {
    imagePending.delete(key);
  });
  imagePending.set(key, request);
  return request;
}

interface ImagePreviewState {
  /** 图片展示名称。 */ name: string;
  /** 会话内协议引用；运行中尚未落盘时可省略。 */ ref?: string;
  /** 已缓存或发送瞬间保留的图像地址。 */ src?: string;
  /** 关闭弹窗后归还焦点的触发按钮。 */ anchor: HTMLButtonElement;
}

interface SentImageProps {
  /** 预览路由所属会话。 */ route: string;
  /** 图片展示名称。 */ name: string;
  /** 实际投递方式；运行中待核实时省略。 */ delivery?: InputReceipt['delivery'];
  /** 会话内协议引用；运行中尚未落盘时可省略。 */ refPath?: string;
  /** 发送瞬间保留的缩略图地址，用于即时展示与过渡防闪烁。 */ fallbackSrc?: string;
  /** 当前是否处于运行中乐观展示态。 */ pending?: boolean;
  /** 与正文图片标记相同的出现序号。 */ number?: number;
  /** 主进程文件预览接口。 */ previewFile?: Desktop['workspace']['previewFile'];
  /** 点击打开大图预览。 */ onOpen(src: string | undefined, anchor: HTMLButtonElement): void;
}

function SentImageAsset({ route, name, delivery, refPath, fallbackSrc, pending, number, previewFile, onOpen }: SentImageProps) {
  const key = route && refPath ? cacheKey(route, refPath) : '';
  const cached = key ? imageCache.get(key) : undefined;
  const [loaded, setLoaded] = useState<{ key: string; src: string }>();
  const [broken, setBroken] = useState(false);
  const resolved = cached ?? (loaded?.key === key ? loaded.src : undefined);
  const src = resolved ?? fallbackSrc;

  useEffect(() => {
    if (!route || !refPath || resolved || !previewFile) return;
    let active = true;
    void loadInputImagePreview(route, refPath, previewFile).then(value => {
      if (active && value) {
        setBroken(false);
        setLoaded({ key, src: value });
      }
    });
    return () => { active = false; };
  }, [key, route, refPath, resolved, previewFile]);

  return <button type="button" className="input-record-item input-record-image" data-input-asset="image"
    data-input-pending={pending ? '' : undefined} data-input-image-ref={number}
    aria-label={`预览图片 ${name}`} title={refPath ? `${name} · ${refPath}` : name}
    onClick={event => onOpen(src, event.currentTarget)}>
    {src && !broken
      ? <span className={INPUT_THUMB_WRAP}>
          <img className={INPUT_THUMB_IMG} src={src} alt={name} draggable={false} onError={() => setBroken(true)} />
        </span>
      : <Image aria-hidden="true" size={15} />}
    <span className={INPUT_META}>
      <span>{number !== undefined ? `#${number} ` : ''}{name}</span>
      <small>{delivery ? modes[delivery] : '发送中'}</small>
    </span>
  </button>;
}

interface ModalProps {
  /** 当前打开的图片信息。 */ target: ImagePreviewState;
  /** 预览路由所属会话。 */ route: string;
  /** 主进程文件预览接口。 */ previewFile?: Desktop['workspace']['previewFile'];
  /** 关闭预览弹窗。 */ close(): void;
}

function SentImageModal({ target, route, previewFile, close }: ModalProps) {
  const cached = target.ref && route ? imageCache.get(cacheKey(route, target.ref)) : undefined;
  const [src, setSrc] = useState<string | null | undefined>(cached ?? target.src);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (cached) return;
    if (!target.ref || !route || !previewFile) {
      if (!target.src) setSrc(null);
      return;
    }
    let active = true;
    void loadInputImagePreview(route, target.ref, previewFile).then(value => {
      if (active) setSrc(current => value ?? current ?? null);
    });
    return () => { active = false; };
  }, [cached, route, target.ref, target.src, previewFile]);

  return <Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className={INPUT_DIALOG_SCRIM} />
      <Dialog.Content className={INPUT_DIALOG_CONTENT} onCloseAutoFocus={event => {
        event.preventDefault();
        if (target.anchor.isConnected) target.anchor.focus({ preventScroll: true });
      }}>
        <header className={INPUT_DIALOG_HEAD}>
          <div className={INPUT_DIALOG_TITLE}>
            <Dialog.Title>{target.name}</Dialog.Title>
            <Dialog.Description>已发送图片预览</Dialog.Description>
          </div>
          <div className={INPUT_DIALOG_ACTIONS}>
            {src && <button type="button" className={INPUT_DIALOG_BTN} aria-label={zoomed ? '适应窗口' : '放大查看'}
              title={zoomed ? '适应窗口' : '放大查看'} onClick={() => setZoomed(value => !value)}>
              {zoomed ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
            </button>}
            <Dialog.Close type="button" className={INPUT_DIALOG_BTN} aria-label="关闭预览" title="关闭预览">
              <X size={18} aria-hidden="true" />
            </Dialog.Close>
          </div>
        </header>
        <div className={cn(INPUT_DIALOG_BODY, zoomed && INPUT_DIALOG_BODY_ZOOMED)} tabIndex={0} role="region" aria-label="图片画布">
          {src
            ? <img src={src} alt={target.name} draggable={false} onClick={() => setZoomed(value => !value)} />
            : src === null
              ? <p role="status">无法预览图片，原件可能已被移除</p>
              : <LoadingState variant="panel" label="正在读取图片…" />}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

/** 按实际用户条目显示投递形式，运行中优先展示乐观附件并在结算后无缝过渡。 */
export function InputRecords({ inputs, target, chatId, pending, thumbnails }: {
  /** 本轮已核实附件。 */ inputs?: TurnSettlement['inputs'];
  /** 当前消息的实际锚点。 */ target?: UserEntryTarget;
  /** 可选会话标识，缺省时沿用当前活动会话。 */ chatId?: string;
  /** 运行中尚未结算的乐观附件。 */ pending?: PendingInput[];
  /** 结算后过渡用的已知缩略图映射。 */ thumbnails?: Record<string, string>;
}) {
  const activeChatId = useWorkbench(s => s.active);
  const resolvedChatId = chatId ?? activeChatId ?? '';
  const route = usePreviewRoute(resolvedChatId);
  const previewFile = useWorkbench(s => s.client?.workspace?.previewFile);
  const [opened, setOpened] = useState<ImagePreviewState>();
  const settled = inputReceipts(inputs, target);
  const isPending = !settled;
  const items = settled ?? pending;
  if (!items?.length) return null;
  let imageNumber = 0;
  return <>
    <div className={SENT_ASSETS} aria-label="已发送的附件">{items.map((item, i) => {
      const fallbackSrc = isPending
        ? (item as PendingInput).thumbnail
        : (item.ref ? thumbnails?.[item.ref] : undefined);
      const number = item.kind === 'image' && item.offset !== undefined ? ++imageNumber : undefined;
      if (item.kind === 'image' && (item.ref || fallbackSrc || isPending)) {
        return <SentImageAsset key={`asset-${i}`} route={route} name={item.name} delivery={item.delivery}
          refPath={item.ref} fallbackSrc={fallbackSrc} pending={isPending} number={number} previewFile={previewFile}
          onOpen={(src, anchor) => setOpened({ name: item.name, ref: item.ref, src, anchor })} />;
      }
      const Icon = kinds[item.kind];
      return <div key={`asset-${i}`} className="input-record-item" data-input-asset={item.kind}
        data-input-pending={isPending ? '' : undefined} data-input-image-ref={number}
        title={item.ref ? `${item.name} · ${item.ref}` : item.name}>
        <Icon aria-hidden="true" size={15} /><span>{number !== undefined ? `#${number} ` : ''}{item.name}</span><small>{item.delivery ? modes[item.delivery] : '发送中'}</small>
      </div>;
    })}</div>
    {opened && <SentImageModal target={opened} route={route} previewFile={previewFile} close={() => setOpened(undefined)} />}
  </>;
}

/** 仅在跟随输出尾部时自动滚动，用户可随时停留查看上文。 */
export function ShellRecord({ fact, error }: {
  /** 属于原命令的执行快照。 */ fact: LocalShellFact;
  /** 落盘或启动阶段的失败。 */ error?: string;
}) {
  const output = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    const node = output.current;
    if (node && follow.current && node.scrollHeight > node.clientHeight) node.scrollTop = node.scrollHeight;
  }, [fact.output]);
  const privateRun = fact.mode === 'private';
  const Mark = privateRun ? LockKeyhole : MessageSquare;
  const Status = fact.status === 'succeeded' ? Check : fact.status === 'failed' ? CircleAlert : fact.status === 'stopped' ? Square : Terminal;
  return <article className={LOCAL_RUN_CARD} data-status={fact.status} data-local-shell={fact.mode}>
    <header><Terminal size={16} aria-hidden="true" /><strong>本地运行</strong>
      <span title={fact.cwd} dir="auto">{fact.cwd}</span>
      <small><Mark size={13} aria-hidden="true" />{privateRun ? '仅自己可见' : '结果会发给模型'}</small>
    </header>
    <div className="local-command"><ChevronRight size={16} aria-hidden="true" /><code>{fact.command}</code>
      <CopyButton label="复制命令" kind="command" text={() => fact.command} /></div>
    {!!fact.output && <pre ref={output} tabIndex={0} aria-label="命令输出" onScroll={({ currentTarget: node }) => {
      follow.current = node.scrollHeight - node.clientHeight - node.scrollTop <= 4;
    }}>{fact.output}</pre>}
    {error && error !== '已停止' && <p role="alert">{error}</p>}
    <footer><span role="status"><Status size={14} aria-hidden="true" />{outcomes[fact.status]}</span>
      {fact.exitCode !== undefined && <span>退出码 {fact.exitCode}</span>}
      {fact.ended !== undefined && <time>{elapsed(fact.started, fact.ended)}</time>}
      {fact.truncated && <span>部分输出已截断</span>}
      {fact.output && <CopyButton label="复制输出" kind="output" text={() => fact.output} />}
    </footer>
  </article>;
}
