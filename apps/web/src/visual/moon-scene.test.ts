import { afterEach, describe, expect, it, vi } from "vitest";
import { MoonController } from "./moon-scene.js";

function fakeElement(insideStage: boolean, blocked = false): Element {
  return {
    closest(selector: string) {
      if (selector === ".stage") return insideStage ? ({} as Element) : null;
      return blocked ? ({} as Element) : null;
    },
  } as unknown as Element;
}

afterEach(() => vi.unstubAllGlobals());

describe("月面控制器交互边界", () => {
  it("仅在舞台空白月面区域命中，交互控件、消息卡片与非舞台区域不误触", () => {
    vi.stubGlobal("Element", Object);
    const moon = new MoonController();
    moon.resize(1280, 800, 1);

    const stageEmpty = fakeElement(true, false);
    const stageControl = fakeElement(true, true);
    const sidebarArea = fakeElement(false, false);

    expect(moon.onSurface(stageEmpty, 1080, 620)).toBe(true);
    expect(moon.onSurface(stageEmpty, 180, 140)).toBe(false);
    expect(moon.onSurface(stageControl, 1080, 620)).toBe(false);
    expect(moon.onSurface(sidebarArea, 1080, 620)).toBe(false);

    expect(moon.impact(stageControl, 1080, 620, 1280, 800)).toBe(false);
    expect(moon.impact(stageEmpty, 1080, 620, 1280, 800)).toBe(true);
    expect(moon.step(false).hitElapsed).toBeCloseTo(0, 4);

    moon.setRunning(true);
    expect(moon.step(false).hitElapsed).toBeGreaterThan(5);
  });

  it("聚焦输入框时释放探照并衰减亮度，切离舞台后可重置爆发", () => {
    vi.stubGlobal("Element", Object);
    const moon = new MoonController();
    moon.resize(1280, 800, 1);
    const stageEmpty = fakeElement(true, false);

    moon.move(stageEmpty, 1080, 620, 1280, 800);
    moon.setEditing(true);
    const dimmed = moon.step(false);
    expect(dimmed.focus).toBe(1);
    expect(dimmed.proximity).toBe(0);

    moon.impact(stageEmpty, 1080, 620, 1280, 800);
    moon.resetInteraction();
    expect(moon.step(false).hitElapsed).toBeGreaterThan(5);
  });
});
