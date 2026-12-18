import { describe, expect, test } from 'bun:test';
import { attachmentPage, pastePresentation } from './layout';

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

  test('默认九十九行只折叠，一百行打开菜单，混合换行按逻辑行计算', () => {
    expect(pastePresentation('行\n'.repeat(98) + '末尾')).toBe('fold');
    expect(pastePresentation('行\n行\r\n行\r'.repeat(33) + '末尾')).toBe('offer');
  });

  test('正的自定义阈值只对已折叠的文本生效', () => {
    expect(pastePresentation('行\n'.repeat(9) + '末尾', 10)).toBe('text');
    expect(pastePresentation('行\n'.repeat(23) + '末尾', 25)).toBe('fold');
    expect(pastePresentation('行\n'.repeat(24) + '末尾', 25)).toBe('offer');
  });

  test('零阈值关闭自动菜单，不改变短文本和长文本的折叠门槛', () => {
    expect(pastePresentation('行\n'.repeat(9) + '末尾', 0)).toBe('text');
    expect(pastePresentation('行\n'.repeat(10) + '末尾', 0)).toBe('fold');
    expect(pastePresentation('行\n'.repeat(99) + '末尾', 0)).toBe('fold');
    expect(pastePresentation('字'.repeat(1000), 0)).toBe('text');
    expect(pastePresentation('字'.repeat(1001), 0)).toBe('fold');
  });
});
