/** 输入上方的一行附件：用实际视口翻页，不把发送控件卷入滚动。 */
import { Check, ChevronLeft, ChevronRight, ClipboardCopy, File, FileArchive, FileAudio, FileCode, FileImage, FileSpreadsheet,
  FileText, FileVideo, Folder, Plus, X } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent, KeyboardEvent } from 'react';
import type { ImageAnchor } from '@omp-bot/protocol';
import type { ComposerAsset, InputFile } from '../../../shared/input';
import { DropdownMenu, Tooltip } from '../../components/ui';
import { cn } from '../../lib/cn';
import { attachmentPage } from './layout';
import {
  ATTACH_CARD_BASE,
  ATTACH_CARD_DEFAULT,
  ATTACH_CARD_IMAGE,
  ATTACH_GLYPH_BASE,
  ATTACH_GLYPH_TONES,
  ATTACH_INDENT,
  ATTACH_ITEM_BASE,
  ATTACH_ITEM_IMAGE,
  ATTACH_ITEM_INTERACTIVE,
  ATTACH_LABEL,
  ATTACH_LABEL_SMALL,
  ATTACH_LABEL_STRONG,
  ATTACH_MENU,
  ATTACH_MENU_ITEM,
  ATTACH_MENU_SEPARATOR,
  ATTACH_PAGE_BTN,
  ATTACH_REMOVE_BTN,
  ATTACH_REMOVE_REST_DEFAULT,
  ATTACH_REMOVE_REST_IMAGE,
  ATTACH_SCROLL,
  ATTACH_STRIP,
  ATTACH_TRACK,
  ATTACH_TRIGGER_BTN,
} from './styles';

export type PasteAsset = Extract<ComposerAsset, { kind: 'paste' }>;
type GlyphTone = keyof typeof ATTACH_GLYPH_TONES;

const fileTypes: ReadonlyArray<{
  /** 类型图标组件。 */ icon: typeof FileText;
  /** 简短格式标签。 */ label: string;
  /** 文件名匹配模式。 */ pattern: RegExp;
  /** 图标色调键。 */ tone: GlyphTone;
}> = [
  { icon: FileText, label: '文档', pattern: /\.(pdf|docx?|md|rtf|txt|odt|pptx?)$/i, tone: 'violet' },
  { icon: FileSpreadsheet, label: '表格', pattern: /\.(csv|tsv|xlsx?|ods)$/i, tone: 'mint' },
  { icon: FileArchive, label: '压缩文件', pattern: /\.(zip|7z|rar|tgz|gz|tar)$/i, tone: 'amber' },
  { icon: FileCode, label: '代码或配置', pattern: /\.(json|ya?ml|toml|[cm]?[jt]sx?|css|html?|py|rs|go|java|[ch](pp)?|sh|ps1|sql|xml)$/i, tone: 'blue' },
];
const media = {
  image: { icon: FileImage, label: '图片', tone: 'violet' as GlyphTone },
  audio: { icon: FileAudio, label: '音频', tone: 'mint' as GlyphTone },
  video: { icon: FileVideo, label: '视频', tone: 'blue' as GlyphTone },
  folder: { icon: Folder, label: '文件夹 · 路径引用', tone: 'amber' as GlyphTone },
};
const generic = { icon: File, label: '文件', tone: 'blue' as GlyphTone };
const modes: Record<PasteAsset['mode'], string> = { inline: '保留折叠', xml: '包裹为 XML', file: '保存为会话文件' };

/** 工具栏添加入口不会替代原生文件或目录选择。 */
export function AddAttachments({ pick, copy }: {
  /** 打开原生选择框。 */ pick(kind: 'file' | 'folder'): void;
  /** 附件存在时可明确复制整份草稿。 */ copy?: () => void;
}) {
  return <DropdownMenu.Root>
    <Tooltip text="添加附件">
      <DropdownMenu.Trigger asChild>
        <button type="button" id="attachBtn" className={cn('cp-control', ATTACH_TRIGGER_BTN)} aria-label="添加附件"><Plus aria-hidden="true" /></button>
      </DropdownMenu.Trigger>
    </Tooltip>
    <DropdownMenu.Portal>
      <DropdownMenu.Content className={cn('cp-attach-menu', ATTACH_MENU)} sideOffset={8} collisionPadding={10} align="start">
        <DropdownMenu.Item className={ATTACH_MENU_ITEM} onSelect={() => pick('file')}><File size={16} />选择文件</DropdownMenu.Item>
        <DropdownMenu.Item className={ATTACH_MENU_ITEM} onSelect={() => pick('folder')}><Folder size={16} />选择文件夹</DropdownMenu.Item>
        {copy && <><DropdownMenu.Separator className={ATTACH_MENU_SEPARATOR} /><DropdownMenu.Item className={ATTACH_MENU_ITEM} onSelect={copy}><ClipboardCopy size={16} />复制草稿和附件</DropdownMenu.Item></>}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

interface RailProps {
  /** 当前草稿的附件顺序。 */ files: ComposerAsset[];
  /** 内联图片引用（一个授权文件可能对应多个角标）。 */ imageAnchors?: readonly ImageAnchor[];
  /** 当前主动展开的粘贴卡。 */ menu?: string;
  /** 切换或关闭指定粘贴卡菜单。 */ showMenu(id: string | undefined): void;
  /** 预览完整图片或在文件夹中选择。 */ open(file: InputFile, button: HTMLButtonElement): void;
  /** 按需加载目录选中的图片。 */ image(id: string): Promise<string>;
  /** 移除单张卡片或指定的图片引用。 */ remove(id: string, anchorIndex?: number): void;
  /** 选择粘贴内容的交付方式。 */ configure(asset: PasteAsset, mode: PasteAsset['mode']): void;
  /** 将标准或结构化的折叠正文还原为原始可编辑文本。 */ restore(asset: PasteAsset): void;
  /** 复制指定卡片或整份草稿。 */ copy(asset?: ComposerAsset, anchorIndex?: number): void;
}

/** 原生触控滚动、键盘翻页与仅在未到边缘时出现的方向键。 */
interface AttachmentCard {
  /** 获授权的原件。 */ asset: ComposerAsset;
  /** 在正文出现的位置序号；旧附件没有锚点。 */ anchorIndex?: number;
}

export function AttachmentRail(props: RailProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const [directions, setDirections] = useState(0);
  const cards = useMemo<AttachmentCard[]>(() => {
    const { files, imageAnchors } = props;
    if (!imageAnchors?.length) return files.map(asset => ({ asset }));
    const byId = new Map(files.map(asset => [asset.id, asset]));
    const anchored = new Set<string>();
    const items: AttachmentCard[] = [];
    for (const [anchorIndex, { assetId }] of imageAnchors.entries()) {
      const asset = byId.get(assetId);
      if (asset?.kind !== 'image') continue;
      anchored.add(assetId);
      items.push({ asset, anchorIndex });
    }
    for (const asset of files) if (!anchored.has(asset.id)) items.push({ asset });
    return items;
  }, [props.files, props.imageAnchors]);

  function sync() {
    const element = viewport.current;
    if (!element) return;
    const page = attachmentPage(element.scrollLeft, element.clientWidth, element.scrollWidth);
    if ((page.back === null && document.activeElement === back.current) ||
        (page.next === null && document.activeElement === next.current)) element.focus({ preventScroll: true });
    setDirections((page.back !== null ? 1 : 0) | (page.next !== null ? 2 : 0));
  }

  useLayoutEffect(() => {
    const observer = new ResizeObserver(sync);
    observer.observe(viewport.current!);
    observer.observe(track.current!);
    sync();
    return () => observer.disconnect();
  }, []);

  function page(direction: 'back' | 'next' | 'first' | 'last') {
    const element = viewport.current!;
    const target = direction === 'first' ? 0 : direction === 'last' ? element.scrollWidth :
      attachmentPage(element.scrollLeft, element.clientWidth, element.scrollWidth)[direction];
    if (target !== null) element.scrollTo({ left: target });
  }

  function navigate(event: KeyboardEvent) {
    if (event.altKey || event.shiftKey || event.ctrlKey || event.metaKey || event.target !== viewport.current) return;
    const direction = { ArrowLeft: 'back', ArrowRight: 'next', Home: 'first', End: 'last' } as const;
    const action = direction[event.key as keyof typeof direction];
    if (action) { event.preventDefault(); page(action); }
  }

  function copy(event: ClipboardEvent, asset?: ComposerAsset, anchorIndex?: number) {
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    event.preventDefault();
    event.stopPropagation();
    props.copy(asset, anchorIndex);
  }

  return <div className={cn('cp-files cp-attach-strip', ATTACH_STRIP)} data-input-attachments>
    <button ref={back} type="button" hidden={!(directions & 1)} className={cn('cp-attach-page cp-attach-prev', ATTACH_PAGE_BTN)}
      aria-label="上一页附件" onClick={() => page('back')}><ChevronLeft size={15} aria-hidden="true" /></button>
    <div className={cn('cp-attach-scroll', ATTACH_SCROLL)} data-input-attachment-scroll ref={viewport} tabIndex={0} role="region" aria-label="待发送附件"
      onScroll={sync} onKeyDown={navigate} onCopy={copy}>
      <div className={cn('cp-attach-track', ATTACH_TRACK)} role="list" ref={track}>
        {cards.map(({ asset, anchorIndex }, index) => {
          const number = anchorIndex === undefined ? undefined : anchorIndex + 1;
          return <div className={cn('cp-attach-card', ATTACH_CARD_BASE, asset.kind === 'image' ? ATTACH_CARD_IMAGE : ATTACH_CARD_DEFAULT)}
            role="listitem" key={number === undefined ? asset.id : `${asset.id}:${number}`} data-input-asset={asset.kind}
            data-asset-name={asset.kind === 'paste' ? undefined : asset.name} data-input-image-thumbnail={number}
            data-input-mode={asset.kind === 'paste' ? asset.mode : undefined} onCopy={event => copy(event, asset, anchorIndex)}>
            {asset.kind === 'paste' ? <PasteCard asset={asset} {...props} /> : <FileCard file={asset} open={props.open} image={props.image} number={number} />}
            {number !== undefined && <span aria-hidden="true" className="pointer-events-none absolute bottom-0.5 left-0.5 rounded-[4px] bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)] px-0.5 text-[10px] leading-none text-ink">#{number}</span>}
            <button className={cn('cp-attach-remove', ATTACH_REMOVE_BTN, asset.kind === 'image' ? ATTACH_REMOVE_REST_IMAGE : ATTACH_REMOVE_REST_DEFAULT)} type="button" data-remove={index}
              aria-label={asset.kind === 'paste' ? '移除折叠文本' : number === undefined ? `移除 ${asset.name}` : `移除图片 #${number} ${asset.name}`}
              onClick={() => props.remove(asset.id, anchorIndex)}><X size={10} strokeWidth={2.25} aria-hidden="true" /></button>
          </div>;
        })}
      </div>
    </div>
    <button ref={next} type="button" hidden={!(directions & 2)} className={cn('cp-attach-page cp-attach-next', ATTACH_PAGE_BTN)}
      aria-label="下一页附件" onClick={() => page('next')}><ChevronRight size={15} aria-hidden="true" /></button>
  </div>;
}

function CardLabel({ name, label }: {
  /** 卡片主名称。 */ name: string;
  /** 简短格式或预期投递方式。 */ label: string;
}) {
  return <span className={cn('cp-attach-label', ATTACH_LABEL)}>
    <strong className={ATTACH_LABEL_STRONG}>{name}</strong>
    <small className={ATTACH_LABEL_SMALL}>{label}</small>
  </span>;
}

function FileCard({ file, open, image, number }: {
  /** 主进程已准入的文件元数据。 */ file: InputFile;
  /** 打开图片或目录对话框。 */ open: RailProps['open'];
  /** 按需加载目录选中的图片。 */ image: RailProps['image'];
  /** 与内联图片标记相同的编号。 */ number?: number;
}) {
  const target = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<string>();
  useLayoutEffect(() => {
    if (file.kind !== 'image' || file.thumbnail) return;
    let live = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      void image(file.id).then(src => { if (live) setPreview(src); }, () => {});
    }, { root: target.current?.closest('.cp-attach-scroll') });
    if (target.current) observer.observe(target.current);
    return () => { live = false; observer.disconnect(); };
  }, [file.id, file.kind, file.thumbnail, image]);
  const info = file.kind === 'file' ? fileTypes.find(type => type.pattern.test(file.name)) ?? generic : media[file.kind];
  const src = file.thumbnail ?? preview;
  const bits = file.kind === 'image' && src ? <img src={src} alt="" draggable={false} /> : <>
    <span className={cn('cp-attach-glyph', ATTACH_GLYPH_BASE, ATTACH_GLYPH_TONES[info.tone])} data-tone={info.tone}><info.icon size={15} aria-hidden="true" /></span>
    {file.kind !== 'image' && <CardLabel name={file.name} label={info.label} />}
  </>;
  const title = file.displayPath ?? file.name;
  return file.kind === 'image' || file.kind === 'folder'
    ? <button ref={target} type="button"
      className={cn('cp-attach-item', file.kind === 'image' ? ATTACH_ITEM_IMAGE : cn(ATTACH_ITEM_BASE, ATTACH_ITEM_INTERACTIVE))}
      title={title}
      aria-label={`${file.kind === 'image' ? number === undefined ? '预览图片' : `预览图片 #${number}` : '展开文件夹'} ${file.name}`}
      onClick={event => open(file, event.currentTarget)}>{bits}</button>
    : <div className={cn('cp-attach-item', ATTACH_ITEM_BASE)} title={title}>{bits}</div>;
}

function PasteCard({ asset, menu, showMenu, configure, restore }: RailProps & {
  /** 已折叠的原始文本。 */ asset: PasteAsset;
}) {
  const restoring = useRef(false);
  return <DropdownMenu.Root open={menu === asset.id} onOpenChange={open => showMenu(open ? asset.id : undefined)}>
    <DropdownMenu.Trigger asChild>
      <button type="button" className={cn('cp-attach-item', ATTACH_ITEM_BASE, ATTACH_ITEM_INTERACTIVE)} aria-label="粘贴文本，选择处理方式">
        <span className={cn('cp-attach-glyph', ATTACH_GLYPH_BASE, ATTACH_GLYPH_TONES.violet)} data-tone="violet"><FileText size={15} aria-hidden="true" /></span>
        <CardLabel name="粘贴文本" label={asset.mode === 'inline' ? '已折叠' : modes[asset.mode]} />
      </button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content className={cn('cp-attach-menu', ATTACH_MENU)} data-input-paste-menu sideOffset={8} collisionPadding={10} align="start"
        onCloseAutoFocus={event => {
          if (restoring.current) { event.preventDefault(); restoring.current = false; }
        }}>
        {(['inline', 'xml', 'file'] as const).map(mode => <DropdownMenu.Item key={mode} className={ATTACH_MENU_ITEM} onSelect={() => configure(asset, mode)}>
          {mode === asset.mode ? <Check size={16} aria-hidden="true" /> : <span className={cn('cp-attach-indent', ATTACH_INDENT)} />}{modes[mode]}
        </DropdownMenu.Item>)}
        <DropdownMenu.Item className={ATTACH_MENU_ITEM} onSelect={() => { restoring.current = true; restore(asset); }}>还原为可编辑文本</DropdownMenu.Item>
        <DropdownMenu.Separator className={ATTACH_MENU_SEPARATOR} /><DropdownMenu.Item className={ATTACH_MENU_ITEM}>取消</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
