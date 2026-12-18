import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { InputFile } from '../../../shared/input';
import { MagicTextarea } from '../../magic/text';
import { bootTestWorkbench } from '../../stream/__tests__/boot';
import { AttachmentRail } from '../attachments/rail';
import { atomicSelection, copyDraftSelection, DraftUndo, inputReplacement, projectDraft, replaceDraft, type DraftContent } from '../image-editor';

beforeAll(bootTestWorkbench);

const red: InputFile = { id: 'file-red', kind: 'image', name: '红.png' };
const blue: InputFile = { id: 'file-blue', kind: 'image', name: '蓝.png' };

function editRange(draft: DraftContent, from: number, to: number, insert: string) {
  return replaceDraft(draft, projectDraft(draft), from, to, insert);
}

test('混排替换选区、保留 UTF-16 偏移以及同位置的重复引用', () => {
  const draft: DraftContent = { text: '甲🚀删掉丙', files: [blue] };
  const next = replaceDraft(draft, projectDraft(draft), 3, 5, '乙\r\n', [red, blue], [
    { assetId: red.id, offset: 0 }, { assetId: red.id, offset: 0 }, { assetId: blue.id, offset: 3 },
  ]);
  expect(next.text).toBe('甲🚀乙\n丙');
  expect(next.imageAnchors).toEqual([{ assetId: red.id, offset: 3 }, { assetId: red.id, offset: 3 }, { assetId: blue.id, offset: 5 }]);
  expect(next.files).toEqual([blue, red]);
  expect(projectDraft(next).value).toBe('甲🚀▧\u00a0#1▧\u00a0#2乙\n▧\u00a0#3丙');
  expect(next.selection).toEqual([17, 17, 'none']);
});

test('部分选中必须整块替换，删最后一个引用时才移除缩略图资产', () => {
  const draft: DraftContent = { text: '甲乙', files: [red, blue], imageAnchors: [
    { assetId: red.id, offset: 1 }, { assetId: red.id, offset: 1 }, { assetId: blue.id, offset: 2 },
  ] };
  expect(atomicSelection(projectDraft(draft), 3, 3)).toEqual([5, 5, 'none']);
  expect(atomicSelection(projectDraft(draft), 2, 4, 'backward')).toEqual([1, 5, 'backward']);
  const afterFirst = editRange(draft, 2, 4, '');
  expect(afterFirst.files).toEqual([red, blue]);
  expect(projectDraft(afterFirst).value).toBe('甲▧\u00a0#1乙▧\u00a0#2');
  const afterLast = editRange(afterFirst, 1, 5, '中');
  expect(afterLast.files).toEqual([blue]);
  expect(afterLast.imageAnchors).toEqual([{ assetId: blue.id, offset: 3 }]);
  expect(projectDraft(afterLast).value).toBe('甲中乙▧\u00a0#1');
});

test('复制投影选区只带获授权的图片，保留重复引用而不解释正文里的编号和标签', () => {
  const draft: DraftContent = { text: '甲#1乙<IMG id="5"/>丙', files: [red, blue], imageAnchors: [
    { assetId: red.id, offset: 3 }, { assetId: red.id, offset: 4 },
  ] };
  const selection = copyDraftSelection(draft, projectDraft(draft), 1, 12);
  expect(selection).toEqual({ text: '#1乙', files: [red], imageAnchors: [{ assetId: red.id, offset: 2 }, { assetId: red.id, offset: 3 }] });
  const literal = editRange(draft, 1, 1, '▧\u00a0#1');
  expect(literal.text).toBe('甲▧\u00a0#1#1乙<IMG id="5"/>丙');
  expect(literal.imageAnchors).toEqual([{ assetId: red.id, offset: 7 }, { assetId: red.id, offset: 8 }]);
  const notGranted = replaceDraft(draft, projectDraft(draft), 0, 0, '', [], [{ assetId: 'D:/fake.png', offset: 0 }]);
  expect(notGranted.imageAnchors).toEqual(draft.imageAnchors);
});

test('撤销和重做同时恢复图片、真实正文和选区；发送清空后不复活旧附件', () => {
  const draft: DraftContent = { text: '始🚀删尾', files: [], selection: [3, 4, 'forward'] };
  const inserted = replaceDraft(draft, projectDraft(draft), 3, 4, '插入\n正文', [red], [{ assetId: red.id, offset: 2 }]);
  const removed = editRange(inserted, 5, 9, '');
  const history = new DraftUndo();
  history.record(draft, inserted);
  history.record(inserted, removed);
  expect(history.step(removed, false)).toEqual(inserted);
  expect(history.step(inserted, false)).toEqual(draft);
  expect(history.step(draft, true)).toEqual(inserted);
  expect(history.step({ text: '', files: [] }, false)).toBeUndefined();
  const legacy = editRange(draft, 3, 4, '插入\n正文');
  expect(legacy).toEqual({ text: '始🚀插入\n正文尾', files: [], selection: [8, 8, 'none'] });
  expect(inputReplacement('甲甲甲甲', '甲甲甲', 1, [2, 2, 'none'])).toEqual({ start: 1, end: 2, insert: '' });
});

test('斜杠徽标去除时随正文移动图片，但其前方的图片不能被徽标藏起来', () => {
  const draft: DraftContent = { text: '/plan  任务', files: [blue], imageAnchors: [{ assetId: blue.id, offset: 7 }] };
  expect(projectDraft(draft).prefix).toBe(7);
  const next = editRange(draft, 0, 7, '');
  expect(projectDraft(next).value).toBe('▧\u00a0#1任务');
  expect(next.imageAnchors).toEqual([{ assetId: blue.id, offset: 0 }]);
  expect(projectDraft({ ...draft, imageAnchors: [{ assetId: blue.id, offset: 0 }] }).prefix).toBe(0);
});

test('真实锚点生成一致的镜像与缩略图编号，旧图片和手写文字无编号', () => {
  const base: DraftContent = { text: '手写 #1', files: [red, blue] };
  const draft = replaceDraft(base, projectDraft(base), 0, 0, '', [], [{ assetId: blue.id, offset: 0 }, { assetId: blue.id, offset: 0 }]);
  const view = projectDraft(draft);
  const html = renderToStaticMarkup(<>
    <MagicTextarea value={view.value} images={view.tokens} ref={{ current: null }} readOnly />
    <AttachmentRail files={draft.files} imageAnchors={draft.imageAnchors} image={async () => ''}
      showMenu={() => {}} open={() => {}} remove={() => {}} configure={() => {}} restore={() => {}} copy={() => {}} />
  </>);
  expect(html.match(/data-input-image-anchor="(\d+)"/gu)?.map(match => match.at(-2))).toEqual(['1', '2']);
  expect(html.match(/data-input-image-thumbnail="(\d+)"/gu)?.map(match => match.at(-2))).toEqual(['1', '2']);
  expect(html).toContain('aria-label="移除图片 #2 蓝.png"');
  expect(html).toContain('aria-label="移除 红.png"');
});
