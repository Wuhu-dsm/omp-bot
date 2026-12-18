/** 选取、拖入与剪贴内容只写入当前工作区的当前草稿。 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent, HTMLAttributes, ReactNode, RefObject, TextareaHTMLAttributes } from 'react';
import type { ImageAnchor, ProviderScope } from '@omp-bot/protocol';
import type { ComposerAsset, InputFile, PasteResult } from '../../../shared/input';
import { message } from '../../components/ui';
import type { Draft } from '../../model';
import { useWorkbench } from '../../store';
import { FolderSelection, ImagePreview, SensitivePaste } from './dialogs';
import { copyDraftSelection, sameDraftPosition, withAssets } from '../image-editor';
import { activeDraft, type DraftEditor, type DraftPoint } from '../use-draft-editor';
import { pastePresentation } from './layout';
import { AddAttachments, AttachmentRail, type PasteAsset } from './rail';

interface AttachmentBindings {
  /** 正文前的附件条和当前附件对话框。 */ row: ReactNode;
  /** 输入工具栏内的添加入口。 */ button: ReactNode;
  /** 输入器外框接收本机文件拖放。 */ drop: HTMLAttributes<HTMLDivElement>;
  /** 原生文字输入接收剪贴内容，不接管普通文字复制。 */ editing: TextareaHTMLAttributes<HTMLTextAreaElement>;
}

type Overlay = {
  /** 文件内容经主进程复核后按用途打开。 */ type: 'asset';
  /** 当前所选的卡片。 */ file: InputFile;
  /** 关闭时归还焦点。 */ origin: HTMLButtonElement;
} | {
  /** 未落入草稿的脱敏结果。 */ type: 'sensitive';
  /** 确认后插入脱敏文本。 */ apply(): void;
};

/** 粘贴、删图及还原折叠文本都使用相同的图文选区和撤销记录。 */
export function useAttachments(input: RefObject<HTMLTextAreaElement | null>, draft: Draft, scope: ProviderScope, editor: DraftEditor): AttachmentBindings {
  const active = useWorkbench(state => state.active);
  const api = useWorkbench(state => state.client.input);
  const { cwd, tabId, sessionPath } = scope;
  const authority = useMemo(() => ({ cwd, tabId, sessionPath }), [cwd, tabId, sessionPath]);
  const key = JSON.stringify([active, cwd, tabId, sessionPath]);
  const revision = useRef(0);
  const pendingPaste = useRef<number | null>(null);
  const deferredPaste = useRef<{ result: PasteResult; captured: DraftPoint; time: number }>(null);
  const latest = useRef(editor);
  useLayoutEffect(() => { latest.current = editor; }, [editor]);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [menu, setMenu] = useState<string>();
  const [overlay, setOverlay] = useState<Overlay>();
  const chooser = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    setOverlay(undefined);
    setMenu(undefined);
    setDragging(false);
    dragDepth.current = 0;
    deferredPaste.current = null;
    return () => { revision.current++; };
  }, [key]);

  useLayoutEffect(() => useWorkbench.subscribe((state, previous) => {
    if (state.active !== previous.active || state.project.cwd !== previous.project.cwd) {
      revision.current++;
      return;
    }
    const before = activeDraft(previous);
    const after = activeDraft(state);
    if (!after.text && !after.files.length && !after.selection && after.files !== before.files) {
      // 投递清空使用新的文件数组，迟到的拖放或解码不能进入下一轮。
      revision.current++;
      deferredPaste.current = null;
      setOverlay(undefined);
      setMenu(undefined);
    }
  }), []);

  const readImage = useCallback((id: string) => api.image(authority, id), [api, authority]);
  const readChildren = useCallback((id: string) => api.children(authority, id), [api, authority]);

  function add(files: ComposerAsset[], replace?: string) {
    const state = useWorkbench.getState();
    const previous = activeDraft(state).files;
    const next = withAssets(previous, files, replace);
    if (next !== previous) latest.current.files(next);
  }

  async function collect(request: Promise<InputFile[]>) {
    const time = revision.current;
    try {
      const files = await request;
      if (revision.current !== time || !files.length) return;
      add(files);
      input.current?.focus({ preventScroll: true });
    } catch (error) {
      if (revision.current === time) message.error(error instanceof Error ? error.message : '无法添加附件');
    }
  }

  function remove(id: string, index?: number) {
    const point = editor.point();
    const token = index === undefined ? undefined : point?.view.tokens[index];
    if (point && token) editor.replace(point, token.from, token.to, '');
    else if (index === undefined) editor.files(activeDraft(useWorkbench.getState()).files.filter(asset => asset.id !== id));
    input.current?.focus({ preventScroll: true });
  }

  function applyPaste(result: PasteResult, captured: DraftPoint, time: number) {
    if (time !== revision.current || input.current?.readOnly) return;
    const live = latest.current.point();
    if (!live) {
      // A decoding result may arrive while the IME still owns the native edit buffer.
      deferredPaste.current = { result, captured, time };
      return;
    }
    // Keep the original selection unless the text or the relative image positions changed.
    const point = sameDraftPosition(live.draft, captured.draft) ? { ...live, selection: captured.selection } : live;
    const presentation = result.imageAnchors?.length ? 'text' : pastePresentation(result.text, result.threshold);
    const folded: PasteAsset | undefined = presentation === 'text' ? undefined :
      { kind: 'paste', mode: 'inline', id: crypto.randomUUID(), text: result.text };
    if (result.text || result.imageAnchors?.length) {
      latest.current.replace(point, point.selection[0], point.selection[1], folded ? '' : result.text,
        folded ? [...result.files, folded] : result.files, result.imageAnchors);
    } else add(result.files);
    if (folded && presentation === 'offer') setMenu(folded.id);
  }

  useLayoutEffect(() => {
    const pending = deferredPaste.current;
    if (!pending) return;
    deferredPaste.current = null;
    applyPaste(pending.result, pending.captured, pending.time);
  });

  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (event.currentTarget.readOnly) return;
    const clip = event.clipboardData;
    const data = { text: clip.getData('text/plain'), html: clip.getData('text/html'), rich: clip.getData('application/x-omp-richtext') };
    // Chromium 有时不暴露原生 OMP MIME；真实事件仍需让 preload 补齐。
    if (!event.nativeEvent.isTrusted && !data.text && !data.html && !data.rich && !clip.files.length) return;
    event.preventDefault();
    const time = revision.current;
    if (pendingPaste.current === time || deferredPaste.current?.time === time) {
      message.info('正在识别上一次粘贴，请稍候');
      return;
    }
    const point = editor.point();
    if (!point) return;
    pendingPaste.current = time;
    // 必须在本次粘贴事件栈内进入 preload，真实剪贴文件不能由脚本冒充。
    void api.paste(authority, data).then(result => {
      if (time !== revision.current) return;
      if (result.sensitive) setOverlay({ type: 'sensitive', apply: () => applyPaste(result, point, time) });
      else applyPaste(result, point, time);
    }).catch(error => {
      if (time === revision.current) message.error(error instanceof Error ? error.message : '无法识别粘贴内容，草稿未更改');
    }).finally(() => { if (pendingPaste.current === time) pendingPaste.current = null; });
  }

  function writeClipboard(text: string, files: ComposerAsset[], anchors?: ImageAnchor[]) {
    return anchors?.length ? api.copy(authority, text, files, anchors) : api.copy(authority, text, files);
  }

  function copy(asset?: ComposerAsset, anchorIndex?: number) {
    const time = revision.current;
    const current = activeDraft(useWorkbench.getState());
    const anchors = asset ? (anchorIndex === undefined ? undefined : [{ assetId: asset.id, offset: 0 }]) : current.imageAnchors;
    void writeClipboard(asset ? '' : current.text, asset ? [asset] : current.files, anchors).then(() => {
      if (time === revision.current) message.success(asset ? '已复制附件' : '已复制草稿和附件');
    }, error => {
      if (time === revision.current) message.error(error instanceof Error ? error.message : '无法复制附件');
    });
  }

  function copySelection(event: ClipboardEvent<HTMLTextAreaElement>, cut = false) {
    if (!editor.view.tokens.length) return;
    const point = editor.point();
    if (!point) {
      // A native copy during IME must not leak the editor's projected image glyphs.
      event.preventDefault();
      return;
    }
    const [start, end] = point.selection;
    if (start === end) return;
    const selected = copyDraftSelection(point.draft, point.view, start, end);
    if (!selected.imageAnchors.length) return; // Plain text and its usual clipboard semantics remain native.
    event.preventDefault();
    const time = revision.current;
    void writeClipboard(selected.text, selected.files, selected.imageAnchors).then(() => {
      if (cut && time === revision.current && !input.current?.readOnly) latest.current.replace(point, start, end, '');
    }, error => {
      if (time === revision.current) message.error(error instanceof Error ? error.message : '无法复制附件');
    });
  }

  function configure(asset: PasteAsset, mode: PasteAsset['mode']) {
    if (asset.mode !== mode) {
      const state = useWorkbench.getState();
      editor.files(activeDraft(state).files.map(file => file.id === asset.id ? { ...asset, mode } : file));
    }
  }

  function restore(asset: PasteAsset) {
    const point = editor.point();
    if (!point) return;
    const time = revision.current;
    // 浮层释放焦点后再恢复输入，避免其焦点锁吞掉原生插入操作。
    requestAnimationFrame(() => {
      if (time !== revision.current || input.current?.readOnly) return;
      input.current?.focus({ preventScroll: true });
      latest.current.replace(point, point.selection[0], point.selection[1], asset.text, undefined, undefined, asset.id);
    });
  }

  const drop = {
    'data-input-drop-active': dragging || undefined,
    onDragEnter(event) {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      if (!dragDepth.current++) setDragging(true);
    },
    onDragOver(event) {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave() {
      if (dragDepth.current && !--dragDepth.current) setDragging(false);
    },
    onDrop(event) {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      const files = Array.from(event.dataTransfer.files);
      if (files.length) void collect(api.drop(authority, files));
    },
  } satisfies AttachmentBindings['drop'] & {
    /** 向拖入中的用户提示当前目标。 */ 'data-input-drop-active'?: boolean;
  };

  function returnFocus() {
    const origin = overlay?.type === 'asset' ? overlay.origin : input.current;
    const target = origin?.isConnected ? origin : input.current;
    target?.focus({ preventScroll: true });
  }

  const close = () => setOverlay(undefined);
  return {
    row: <>
      {draft.files.length > 0 && <AttachmentRail key={key} files={draft.files} imageAnchors={draft.imageAnchors} menu={menu} showMenu={setMenu} image={readImage}
        open={(file, origin) => setOverlay({ type: 'asset', file, origin })} remove={remove} copy={copy} configure={configure} restore={restore} />}
      {overlay?.type === 'asset' && (overlay.file.kind === 'folder'
        ? <FolderSelection key={overlay.file.id} folder={overlay.file} read={readChildren} close={close} returnFocus={returnFocus}
          apply={files => { add(files, overlay.file.id); close(); }} />
        : <ImagePreview key={overlay.file.id} file={overlay.file} read={readImage} close={close} returnFocus={returnFocus} />)}
      {overlay?.type === 'sensitive' && <SensitivePaste close={close} returnFocus={returnFocus}
        approve={() => { close(); requestAnimationFrame(overlay.apply); }} />}
    </>,
    button: <>
      <input type="file" id="attachmentInput" ref={chooser} multiple hidden onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        if (files.length) void collect(api.drop(authority, files));
        event.currentTarget.value = '';
      }} />
      <AddAttachments copy={draft.files.length ? () => copy() : undefined} pick={kind => {
        if (kind === 'file') chooser.current?.click();
        else void collect(api.pick(authority, 'folder'));
      }} />
    </>,
    drop,
    editing: { onPaste: paste, onCopy: copySelection, onCut: event => copySelection(event, true) },
  };
}
