import { afterEach, describe, expect, it, vi } from "vitest";
import { startCanvasLoop } from "./canvas-loop.js";

function setUpClock() {
  const frames = new Map<number, FrameRequestCallback>();
  const preference = Object.assign(new EventTarget(), { matches: false });
  const page = Object.assign(new EventTarget(), { hidden: false });
  const viewport = Object.assign(new EventTarget(), { matchMedia: () => preference });
  let token = 0;
  vi.stubGlobal("window", viewport);
  vi.stubGlobal("document", page);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++token, callback);
    return token;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  return {
    step(now: number) {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(now);
    },
    hide(hidden: boolean) {
      page.hidden = hidden;
      page.dispatchEvent(new Event("visibilitychange"));
    },
    reduce(matches: boolean) {
      preference.matches = matches;
      preference.dispatchEvent(new Event("change"));
    },
    resize() {
      viewport.dispatchEvent(new Event("resize"));
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("画布动画生命周期", () => {
  it("隐藏后取消绘制，恢复时不把隐藏时长算进动画", () => {
    const clock = setUpClock();
    const draw = vi.fn();
    const loop = startCanvasLoop(draw);
    clock.step(10);
    clock.step(30);
    clock.hide(true);
    clock.resize();
    clock.step(10_000);
    clock.hide(false);
    clock.step(10_001);
    loop.dispose();
    expect(draw.mock.calls).toEqual([
      [0, true],
      [0.02, true],
      [0.02, true],
    ]);
  });

  it("减弱动效时只在失效后重绘，卸载后不再响应主题刷新所需的窗口事件", () => {
    const clock = setUpClock();
    const draw = vi.fn();
    const loop = startCanvasLoop(draw);
    clock.step(10);
    clock.reduce(true);
    clock.step(20);
    clock.step(30);
    clock.resize();
    loop.invalidate();
    clock.step(40);
    loop.dispose();
    clock.reduce(false);
    clock.resize();
    clock.step(50);
    expect(draw.mock.calls).toEqual([
      [0, true],
      [0, false],
      [0, false],
    ]);
  });
});
