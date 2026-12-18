/** The textarea is a projection; only offsets from authorized draft anchors create image tokens. */
import type { ImageAnchor } from '@omp-bot/protocol';
import type { ComposerAsset } from '../../shared/input';
import type { Draft } from '../model';
import { parseLeadingSlashToken, type ParsedSlashPrefix } from '../workflow/slash-token';

export type DraftContent = Pick<Draft, 'text' | 'files' | 'imageAnchors' | 'selection'>;
export type DraftSelection = NonNullable<Draft['selection']>;

interface ImageToken extends ImageAnchor {
  /** Half-open range in the projected textarea, including any hidden slash prefix. */ from: number;
  to: number;
}

export interface DraftView {
  /** Complete projection (without hiding the optional slash prefix). */ value: string;
  tokens: readonly ImageToken[];
  slash: ParsedSlashPrefix | undefined;
  prefix: number;
}

const imageLabel = (number: number) => `▧\u00a0#${number}`;

export function projectDraft({ text, imageAnchors }: Pick<DraftContent, 'text' | 'imageAnchors'>): DraftView {
  let value = text;
  const tokens: ImageToken[] = [];
  if (imageAnchors?.length) {
    value = '';
    let start = 0;
    for (const anchor of imageAnchors) {
      value += text.slice(start, anchor.offset);
      const from = value.length;
      value += imageLabel(tokens.length + 1);
      tokens.push({ ...anchor, from, to: value.length });
      start = anchor.offset;
    }
    value += text.slice(start);
  }
  const candidate = parseLeadingSlashToken(text, 'composer');
  const slash = candidate && (tokens[0]?.offset ?? Infinity) >= candidate.prefixLength ? candidate : undefined;
  return { value, tokens, slash, prefix: slash?.prefixLength ?? 0 };
}

export function textOffset(view: DraftView, position: number): number {
  let offset = position;
  for (const { from, to } of view.tokens) {
    if (from >= position) break;
    offset -= Math.min(position, to) - from;
  }
  return offset;
}

export function atomicSelection(view: DraftView, start: number, end: number, direction: DraftSelection[2] = 'none'): DraftSelection {
  if (start === end) {
    const token = view.tokens.find(({ from, to }) => from < start && start < to);
    if (token) start = end = start - token.from < token.to - start ? token.from : token.to;
  } else {
    for (const { from, to } of view.tokens) {
      if (from < start && start < to) start = from;
      if (from < end && end < to) end = to;
    }
  }
  return [start, end, direction];
}

export function selectedImages(view: DraftView, start: number, end: number) {
  return start === end ? [] : view.tokens.filter(({ from, to }) => from < end && to > start);
}

/** Compute one replacement from a native input event, without interpreting lookalike image text. */
export function inputReplacement(before: string, after: string, caret: number, selection?: DraftSelection) {
  const delta = after.length - before.length;
  if (selection) {
    const [start, end] = selection;
    const edge = end + delta;
    if (edge >= start && before.slice(0, start) === after.slice(0, start) && before.slice(end) === after.slice(edge)) {
      return { start, end, insert: after.slice(start, edge) };
    }
  }
  // Bias the diff toward the actual caret (e.g. Backspace amongst repeated characters).
  let edge = after.length;
  let end = before.length;
  while (edge > caret && end && after[edge - 1] === before[end - 1]) { edge--; end--; }
  let start = 0;
  while (start < edge && start < end && after[start] === before[start]) start++;
  return { start, end, insert: after.slice(start, edge) };
}

export function withAssets(existing: ComposerAsset[], incoming: ComposerAsset[], removeId?: string): ComposerAsset[] {
  if (!incoming.length && !removeId) return existing;
  const index = removeId === undefined ? -1 : existing.findIndex(asset => asset.id === removeId);
  if (removeId !== undefined && index === -1) return existing;
  const ids = new Set(existing.map(asset => asset.id));
  const additions = incoming.filter(asset => !ids.has(asset.id) && ids.add(asset.id));
  return index !== -1 ? [...existing.slice(0, index), ...additions, ...existing.slice(index + 1)] :
    additions.length ? [...existing, ...additions] : existing;
}

/** Apply one projected range edit, retaining file grants while keeping references independently ordered. */
export function replaceDraft(draft: DraftContent, view: DraftView, start: number, end: number, insert: string,
  incoming: ComposerAsset[] = [], anchors?: ImageAnchor[], removeId?: string): DraftContent {
  [start, end] = atomicSelection(view, start, end);
  const from = textOffset(view, start);
  const to = textOffset(view, end);
  const files = withAssets(draft.files, incoming, removeId);
  const normalize = insert.includes('\r');
  const validIds = anchors?.length ? new Set(files.filter(file => file.kind === 'image').map(file => file.id)) : undefined;
  // Native textarea normalizes CRLF. Normalize inserted offsets by the same amount.
  const added = validIds && anchors?.flatMap(({ assetId, offset }) => validIds.has(assetId) && offset >= 0 && offset <= insert.length ?
    [{ assetId, offset: from + (normalize ? insert.slice(0, offset).replace(/\r\n?/gu, '\n').length : offset) }] : []);
  if (normalize) insert = insert.replace(/\r\n?/gu, '\n');
  const text = draft.text.slice(0, from) + insert + draft.text.slice(to);
  let caret = start + insert.length;
  if (!view.tokens.length && !added?.length) return { text, files, selection: [caret, caret, 'none'] };
  const delta = insert.length - (to - from);
  const leading: ImageAnchor[] = [];
  const trailing: ImageAnchor[] = [];
  const removed = new Set<string>();
  for (const { assetId, offset, from: left, to: right } of view.tokens) {
    if (assetId === removeId || right > start && left < end) removed.add(assetId);
    else if (right <= start) leading.push({ assetId, offset });
    else trailing.push({ assetId, offset: offset + delta });
  }
  const imageAnchors = [...leading, ...added ?? [], ...trailing];
  for (let index = 0; index < (added?.length ?? 0); index++) caret += imageLabel(leading.length + index + 1).length;
  for (const anchor of imageAnchors) removed.delete(anchor.assetId);
  for (const asset of incoming) removed.delete(asset.id);
  return { text, imageAnchors: imageAnchors.length ? imageAnchors : undefined,
    files: removed.size ? files.filter(file => !removed.has(file.id)) : files, selection: [caret, caret, 'none'] };
}

export function copyDraftSelection(draft: DraftContent, view: DraftView, start: number, end: number) {
  const offset = textOffset(view, start);
  const anchors = selectedImages(view, start, end).map(({ assetId, offset: at }) => ({ assetId, offset: at - offset }));
  const ids = new Set(anchors.map(anchor => anchor.assetId));
  return { text: draft.text.slice(offset, textOffset(view, end)), files: draft.files.filter(file => ids.has(file.id)), imageAnchors: anchors };
}

export function sameDraftPosition(a: DraftContent, b: DraftContent): boolean {
  return a.text === b.text && (a.imageAnchors === b.imageAnchors || Boolean(
    a.imageAnchors?.length === b.imageAnchors?.length &&
    a.imageAnchors?.every((anchor, index) => anchor.assetId === b.imageAnchors?.[index].assetId && anchor.offset === b.imageAnchors[index].offset)));
}

export function sameDraftContent(a: DraftContent, b: DraftContent): boolean {
  return a.files === b.files && sameDraftPosition(a, b);
}

/** Undo transactions are content edits, not selections or unrelated model changes. */
export class DraftUndo {
  private back: DraftContent[] = [];
  private forward: DraftContent[] = [];
  private last: DraftContent | undefined;
  private group: string | undefined;

  private sync(current: DraftContent) {
    if (this.last && sameDraftContent(this.last, current)) return;
    this.back.length = this.forward.length = 0;
    this.group = undefined;
  }

  record(before: DraftContent, after: DraftContent, group?: string) {
    this.sync(before);
    if (sameDraftContent(before, after)) return;
    if (!group || group !== this.group || before.selection?.[0] !== this.last?.selection?.[0] ||
        before.selection?.[1] !== this.last?.selection?.[1]) {
      this.back.push(before);
      if (this.back.length > 100) this.back.shift();
    }
    this.forward.length = 0;
    this.last = after;
    this.group = group;
  }

  step(current: DraftContent, redo: boolean): DraftContent | undefined {
    this.sync(current);
    const next = (redo ? this.forward : this.back).pop();
    if (!next) return;
    (redo ? this.back : this.forward).push(current);
    this.last = next;
    this.group = undefined;
    return next;
  }
}
