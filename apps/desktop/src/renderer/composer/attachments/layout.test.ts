import { describe, expect, test } from 'bun:test';
import { attachmentPage, pasteAnchor, pastePresentation, replaceSelection } from './layout';

describe('输入附件可见范围', () => {
  test('窄处按整页前进，只保留可滚方向，末页不足一页不会越界', () => {
    expect(attachmentPage(0, 320, 977)).toEqual({ back: null, next: 320 });
    expect(attachmentPage(320, 320, 977)).toEqual({ back: 0, next: 640 });
    expect(attachmentPage(640, 320, 977)).toEqual({ back: 320, next: 657 });
    expect(attachmentPage(657, 320, 977)).toEqual({ back: 337, next: null });
  });

  test('恰好装下不占方向空间，缩放造成的亚像素差不会显示空箭头', () => {
    expect(attachmentPage(0, 510, 510)).toEqual({ back: null, next: null });
    expect(attachmentPage(159.65, 510, 670)).toEqual({ back: 0, next: null });
  });
});

describe('粘贴正文与折叠卡', () => {
  test('必须超过十行或一千字符才折叠，Windows 换行只计算一次', () => {
    expect(pastePresentation('行\r\n'.repeat(9) + '末尾')).toBe('text');
    expect(pastePresentation('行\r\n'.repeat(10) + '末尾')).toBe('fold');
    expect(pastePresentation('字'.repeat(1000))).toBe('text');
    expect(pastePresentation('字'.repeat(1001))).toBe('fold');
  });

  test('从一百行给出处理选项，使用 SDK 覆盖的门槛', () => {
    expect(pastePresentation('行\n'.repeat(98) + '末尾')).toBe('fold');
    expect(pastePresentation('行\n'.repeat(99) + '末尾')).toBe('offer');
    expect(pastePresentation('行\n'.repeat(24) + '末尾', 25)).toBe('offer');
  });

  test('恢复正文替换选区，在混排中保留光标后内容', () => {
    expect(replaceSelection('始🚀删尾', 3, 4, '插入\n正文')).toEqual({ text: '始🚀插入\n正文尾', selection: [8, 8, 'none'] });
  });

  test('正文已变时仍用当前光标继续粘贴，不中止图片', () => {
    const captured = { text: '/goal 旧正文', start: 0, end: 0 };
    const live = { text: '新光标处', start: 4, end: 4 };
    expect(pasteAnchor(captured, live)).toEqual(live);
    expect(pasteAnchor(captured, undefined)).toEqual(captured);
  });
});
