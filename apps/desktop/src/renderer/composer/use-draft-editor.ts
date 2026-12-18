/** Keeps native input and clipboard coordinates separate from the authorized draft value. */
import { useLayoutEffect, useMemo, useRef, useState, type RefObject, type TextareaHTMLAttributes } from 'react';
import type { ImageAnchor } from '@omp-bot/protocol';
import type { ComposerAsset } from '../../shared/input';
import type { Draft, Workbench } from '../model';
import { useWorkbench } from '../store';
import { atomicSelection, DraftUndo, inputReplacement, projectDraft, replaceDraft, sameDraftContent,
  type DraftContent, type DraftSelection, type DraftView } from './image-editor';

export function activeDraft(state: Workbench) {
  return state.chats.find(chat => chat.id === state.active)?.draft ?? state.welcome;
}

export interface DraftPoint {
  /** Snapshot from which the projected selection was captured. */ draft: DraftContent;
  view: DraftView;
  selection: DraftSelection;
}

export interface DraftEditor {
  view: DraftView;
  value: string;
  editing: TextareaHTMLAttributes<HTMLTextAreaElement>;
  point(): DraftPoint | undefined;
  replace(point: DraftPoint, start: number, end: number, text: string, files?: ComposerAsset[], anchors?: ImageAnchor[], removeId?: string): void;
  files(files: ComposerAsset[]): void;
  clearSlash(): void;
}

function domSelection(field: HTMLTextAreaElement, prefix: number): DraftSelection {
  return [field.selectionStart + prefix, field.selectionEnd + prefix, field.selectionDirection];
}

function setSelection(field: HTMLTextAreaElement, [start, end, direction]: DraftSelection, prefix: number) {
  field.setSelectionRange(Math.max(0, start - prefix), Math.max(0, end - prefix), direction);
}

function snapshot({ text, files, imageAnchors, selection }: DraftContent): DraftContent {
  return { text, files, imageAnchors, selection };
}

export function useDraftEditor(input: RefObject<HTMLTextAreaElement | null>, draft: Draft, key: string): DraftEditor {
  const view = useMemo(() => projectDraft(draft), [draft.text, draft.imageAnchors]);
  const nativeValue = view.value.slice(view.prefix);
  const history = useMemo(() => new DraftUndo(), [key]);
  const beforeInput = useRef<DraftSelection>(null);
  const composing = useRef<DraftPoint | null>(null);
  const [composition, setComposition] = useState<string>();

  useLayoutEffect(() => {
    beforeInput.current = null;
    composing.current = null;
    setComposition(undefined);
  }, [key]);

  useLayoutEffect(() => {
    const field = input.current;
    if (!field || composing.current) return;
    const range = draft.selection ?? [view.value.length, view.value.length, 'none'];
    if (domSelection(field, view.prefix).some((value, index) => value !== range[index])) setSelection(field, range, view.prefix);
  }, [input, view, key, draft.selection]);

  function point(): DraftPoint | undefined {
    const field = input.current;
    if (!field || composing.current || field.value !== nativeValue) return;
    const live = activeDraft(useWorkbench.getState());
    if (!sameDraftContent(draft, live)) return;
    return { draft: live, view, selection: atomicSelection(view, ...domSelection(field, view.prefix)) };
  }

  function commit(before: DraftContent, after: DraftContent, group?: string) {
    history.record(snapshot(before), snapshot(after), group);
    useWorkbench.getState().edit({ ...after, imageAnchors: after.imageAnchors });
  }

  function replace(point: DraftPoint, start: number, end: number, text: string, files?: ComposerAsset[], anchors?: ImageAnchor[], removeId?: string) {
    if (!sameDraftContent(point.draft, activeDraft(useWorkbench.getState()))) return;
    commit({ ...snapshot(point.draft), selection: point.selection }, replaceDraft(point.draft, point.view, start, end, text, files, anchors, removeId));
  }

  function nativeEdit(field: HTMLTextAreaElement, prior?: DraftPoint, group?: string) {
    const base = prior?.draft ?? activeDraft(useWorkbench.getState());
    if (!sameDraftContent(base, draft)) return;
    const raw = view.value.slice(0, view.prefix) + field.value;
    if (raw === view.value) return;
    const [caret] = domSelection(field, view.prefix);
    const captured = prior?.selection ?? beforeInput.current ?? undefined;
    beforeInput.current = null;
    const { start, end, insert } = inputReplacement(view.value, raw, caret, captured);
    const selection = captured ?? atomicSelection(view, start, end);
    const after = replaceDraft(base, view, start, end, insert);
    // If Chromium edited only part of a token, the controlled projection must replace it in full.
    commit({ ...snapshot(base), selection }, after, view.tokens.length === (after.imageAnchors?.length ?? 0) ? group : undefined);
  }

  function undo(redo: boolean) {
    const current = point();
    if (!current) return;
    const next = history.step({ ...snapshot(current.draft), selection: current.selection }, redo);
    if (next) useWorkbench.getState().edit(next);
  }

  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    function capture(event: InputEvent) {
      if (!field || field.readOnly || composing.current) return;
      if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
        event.preventDefault();
        undo(event.inputType === 'historyRedo');
        return;
      }
      beforeInput.current = domSelection(field, view.prefix);
    }
    field.addEventListener('beforeinput', capture);
    return () => field.removeEventListener('beforeinput', capture);
  });

  return {
    view,
    value: composing.current ? composition ?? nativeValue : nativeValue,
    replace,
    point,
    files(files) {
      const current = activeDraft(useWorkbench.getState());
      commit(current, { ...snapshot(current), files });
    },
    clearSlash() {
      const current = point();
      if (current && view.prefix) replace(current, 0, view.prefix, '');
    },
    editing: {
      onChange(event) {
        if (composing.current) setComposition(event.currentTarget.value);
        else {
          const type = (event.nativeEvent as InputEvent).inputType;
          const group = ['insertText', 'deleteContentBackward', 'deleteContentForward'].includes(type) ? type : undefined;
          nativeEdit(event.currentTarget, undefined, group);
        }
      },
      onCompositionStart(event) {
        if (event.currentTarget.readOnly) return;
        composing.current = point() ?? null;
      },
      onCompositionEnd(event) {
        const prior = composing.current;
        composing.current = null;
        setComposition(undefined);
        if (prior) nativeEdit(event.currentTarget, prior);
      },
      onSelect(event) {
        const field = event.currentTarget;
        if (composing.current || field.value !== nativeValue) return;
        const raw = domSelection(field, view.prefix);
        const next = atomicSelection(view, ...raw);
        if (next.some((value, index) => value !== raw[index])) setSelection(field, next, view.prefix);
        const latest = activeDraft(useWorkbench.getState());
        if (sameDraftContent(draft, latest) && next.some((value, index) => value !== latest.selection?.[index])) {
          useWorkbench.getState().edit({ selection: next });
        }
      },
      onKeyDown(event) {
        if (event.defaultPrevented || composing.current || event.nativeEvent.isComposing || event.keyCode === 229 || event.currentTarget.readOnly) return;
        const key = event.key.toLowerCase();
        const primary = event.ctrlKey || event.metaKey;
        if (primary && !event.altKey && (key === 'z' || key === 'y')) {
          event.preventDefault();
          undo(key === 'y' || event.shiftKey);
          return;
        }
        if (primary || event.altKey) return;
        const current = point();
        if (!current || !view.tokens.length) return;
        const [start, end, direction] = current.selection;
        if (key === 'backspace' || key === 'delete') {
          const token = start === end && view.tokens.find(({ from, to }) => key === 'backspace' ? to === start : from === start);
          if (!token) return;
          event.preventDefault();
          replace(current, token.from, token.to, '');
        } else if (key === 'arrowleft' || key === 'arrowright') {
          if (start !== end && !event.shiftKey) return;
          const left = key === 'arrowleft';
          const active = direction === 'backward' ? start : end;
          const token = view.tokens.find(({ from, to }) => left ? to === active : from === active);
          if (!token) return;
          event.preventDefault();
          const target = left ? token.from : token.to;
          const fixed = event.shiftKey ? (direction === 'backward' ? end : start) : target;
          const next: DraftSelection = [Math.min(fixed, target), Math.max(fixed, target), target < fixed ? 'backward' : target > fixed ? 'forward' : 'none'];
          setSelection(event.currentTarget, next, view.prefix);
          useWorkbench.getState().edit({ selection: next });
        }
      },
    },
  };
}
