/** 验证统一右侧多标签抽屉的状态机、去重、自动收起概览钩子与拖拽宽度夹紧。 */
import { describe, expect, test } from 'bun:test';
import {
  activeRightDrawerTab,
  clampRightDrawerWidth,
  emptyRightDrawerState,
  reduceRightDrawer,
  RIGHT_DRAWER_MIN_WIDTH,
} from '../model';
import { registerRightDrawerOpenHook, selectChatRightDrawer, useRightDrawerStore } from '../store';

describe('right-drawer model & store', () => {
  test('新增标签、单例去重、多实例并存、关闭回退与关空自动关闭', () => {
    let state = emptyRightDrawerState();
    state = reduceRightDrawer(state, { type: 'openTab', tab: { id: 'review', kind: 'review', title: '改动审阅' } });
    state = reduceRightDrawer(state, { type: 'openTab', tab: { id: 'files', kind: 'files', title: '文件' } });
    state = reduceRightDrawer(state, { type: 'openTab', tab: { id: 'plugins', kind: 'plugins', title: '扩展插件' } });
    state = reduceRightDrawer(state, { type: 'openTab', tab: { id: 'goal:g1', kind: 'goal', goalId: 'g1', title: '目标 · 交付' } });
    expect(state.open).toBe(true);
    expect(state.tabs.map(t => t.id)).toEqual(['review', 'files', 'plugins', 'goal:g1']);
    expect(activeRightDrawerTab(state)?.id).toBe('goal:g1');

    // 重复打开单例标签不产生副本，直接激活
    state = reduceRightDrawer(state, { type: 'openTab', tab: { id: 'review', kind: 'review', title: '改动审阅' } });
    expect(state.tabs.length).toBe(4);
    expect(state.activeTabId).toBe('review');

    // 收起抽屉保留全部已开标签；再次展开恢复原激活标签
    state = reduceRightDrawer(state, { type: 'setOpen', open: false });
    expect(state.open).toBe(false);
    expect(state.tabs.length).toBe(4);
    state = reduceRightDrawer(state, { type: 'setOpen', open: true });
    expect(state.open).toBe(true);
    expect(state.activeTabId).toBe('review');

    // 全部关闭后自动收起；空态再次打开自动默认开启「文件」标签
    for (const id of ['review', 'files', 'plugins', 'goal:g1']) {
      state = reduceRightDrawer(state, { type: 'closeTab', tabId: id });
    }
    expect(state.open).toBe(false);
    expect(state.tabs.length).toBe(0);
    state = reduceRightDrawer(state, { type: 'setOpen', open: true });
    expect(state.open).toBe(true);
    expect(state.tabs.map(t => t.id)).toEqual(['files']);
  });

  test('打开抽屉与打开标签自动触发概览收起钩子', () => {
    let collapsedCount = 0;
    registerRightDrawerOpenHook(() => { collapsedCount++; });
    try {
      const chatId = 'chat-rd-hook';
      useRightDrawerStore.getState().toggle(chatId);
      expect(selectChatRightDrawer(useRightDrawerStore.getState(), chatId).open).toBe(true);
      expect(collapsedCount).toBe(1);

      useRightDrawerStore.getState().openTab(chatId, { id: 'review', kind: 'review', title: '改动审阅' });
      expect(collapsedCount).toBe(2);

      // 收起不触发概览收起钩子
      useRightDrawerStore.getState().toggle(chatId);
      expect(selectChatRightDrawer(useRightDrawerStore.getState(), chatId).open).toBe(false);
      expect(collapsedCount).toBe(2);
      useRightDrawerStore.getState().purgeChat(chatId);
    } finally {
      registerRightDrawerOpenHook(undefined);
    }
  });

  test('抽屉宽度按工作区可用空间安全夹紧', () => {
    expect(clampRightDrawerWidth(120, 1200)).toBe(RIGHT_DRAWER_MIN_WIDTH);
    expect(clampRightDrawerWidth(600, 1200)).toBe(600);
    expect(clampRightDrawerWidth(1100, 1200)).toBe(840);
  });
});
