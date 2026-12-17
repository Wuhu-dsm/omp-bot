import { describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { createWindowMaximizeControls, type MaximizeWindowTarget } from './window-controls';

function createFakeWindow(options?: { fullScreenable?: boolean; destroyed?: boolean }) {
  const emitter = new EventEmitter();
  let maximized = false;
  let fullScreen = false;
  let fullScreenable = options?.fullScreenable ?? true;
  let destroyed = options?.destroyed ?? false;
  const sent: Array<{ channel: string; value: boolean }> = [];
  const calls: string[] = [];

  const win: MaximizeWindowTarget = {
    isMaximized: () => maximized,
    maximize: () => {
      calls.push('maximize');
      maximized = true;
      emitter.emit('maximize');
    },
    unmaximize: () => {
      calls.push('unmaximize');
      maximized = false;
      emitter.emit('unmaximize');
    },
    isFullScreen: () => fullScreen,
    setFullScreen: flag => {
      calls.push(`setFullScreen:${flag}`);
      fullScreen = flag;
      emitter.emit(flag ? 'enter-full-screen' : 'leave-full-screen');
    },
    isFullScreenable: () => fullScreenable,
    setFullScreenable: flag => {
      calls.push(`setFullScreenable:${flag}`);
      fullScreenable = flag;
    },
    on: (event, listener) => emitter.on(event, listener),
    off: (event, listener) => emitter.off(event, listener),
    webContents: {
      isDestroyed: () => destroyed,
      send: (channel, value) => { sent.push({ channel, value }); },
    },
  };

  return {
    win,
    sent,
    calls,
    emit: (event: string) => emitter.emit(event),
    setDestroyed: (value: boolean) => { destroyed = value; },
  };
}

describe('createWindowMaximizeControls', () => {
  test('macOS 下 toggleMaximize 切换系统全屏，并通过 enter/leave-full-screen 推送状态', () => {
    const fake = createFakeWindow({ fullScreenable: false });
    const controls = createWindowMaximizeControls(fake.win, 'darwin');

    expect(controls.isMaximized()).toBe(false);
    controls.toggleMaximize();
    expect(fake.calls).toEqual(['setFullScreenable:true', 'setFullScreen:true']);
    expect(controls.isMaximized()).toBe(true);
    expect(fake.sent).toEqual([{ channel: 'window:maximized', value: true }]);

    controls.toggleMaximize();
    expect(fake.calls).toEqual(['setFullScreenable:true', 'setFullScreen:true', 'setFullScreen:false']);
    expect(controls.isMaximized()).toBe(false);
    expect(fake.sent).toEqual([
      { channel: 'window:maximized', value: true },
      { channel: 'window:maximized', value: false },
    ]);

    controls.dispose();
    fake.win.setFullScreen(true);
    expect(fake.sent).toHaveLength(2);
  });

  test('非 macOS（Windows / Linux）下沿用 maximize / unmaximize 并推送状态', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const fake = createFakeWindow();
      const controls = createWindowMaximizeControls(fake.win, platform);

      expect(controls.isMaximized()).toBe(false);
      controls.toggleMaximize();
      expect(fake.calls).toEqual(['maximize']);
      expect(controls.isMaximized()).toBe(true);
      expect(fake.sent).toEqual([{ channel: 'window:maximized', value: true }]);

      controls.toggleMaximize();
      expect(fake.calls).toEqual(['maximize', 'unmaximize']);
      expect(controls.isMaximized()).toBe(false);
      expect(fake.sent).toEqual([
        { channel: 'window:maximized', value: true },
        { channel: 'window:maximized', value: false },
      ]);

      fake.setDestroyed(true);
      controls.toggleMaximize();
      expect(fake.sent).toHaveLength(2);
      controls.dispose();
    }
  });
});
