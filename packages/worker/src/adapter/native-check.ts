import * as piNatives from "@oh-my-pi/pi-natives";
import type { NativeRuntimeInfo } from "@omp-bot/protocol";

/**
 * 检查 @oh-my-pi/pi-natives 原生插件加载状态、Computer Use 导出与隔离目录。
 * 采用静态 ESM 导入确保单文件编译二进制正确走内嵌 zstd 解压装载链路。
 */
export function probeNativeRuntime(): NativeRuntimeInfo {
  const nativesDir = process.env.PI_NATIVES_DIR?.trim() || null;
  try {
    const mod = piNatives as unknown as Record<string, unknown>;
    const exportCount = Object.keys(mod).length;
    const hasDesktopSession = typeof mod.DesktopSession === "function";
    const visibleWidthFn = mod.visibleWidth as
      | ((text: string, tabWidth: number) => number)
      | undefined;
    const widthCheck =
      typeof visibleWidthFn === "function"
        ? visibleWidthFn("omp-bot", 4) === 7
        : false;

    return {
      loaded: exportCount > 0 && hasDesktopSession && widthCheck,
      nativesDir,
      detail: `ok (exports=${exportCount}, desktopSession=${hasDesktopSession}, widthCheck=${widthCheck})`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      loaded: false,
      nativesDir,
      detail: `load_failed: ${message}`,
    };
  }
}
