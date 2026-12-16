import { startParentWatchdog } from "@oh-my-pi/pi-coding-agent/subprocess/parent-watchdog";
import type * as JsProcessEntry from "@oh-my-pi/pi-coding-agent/eval/js/process-entry";
import { resolveWorkerNativeSource } from "./worker-native-build.ts";

/** 按上游 IPC 协议在同步入口绑定求值器；仅在选中独立进程时加载求值运行时。 */
export async function runJsEvalProcess(): Promise<void> {
  // 该 SDK 子路径只有 import 导出；编译插件保留 SDK 原生同步加载语义。
  const { startJsEvalProcess }: typeof JsProcessEntry = process.env.PI_COMPILED === "true"
    ? require("@omp-bot/worker-native-js-eval")
    : require(resolveWorkerNativeSource("@omp-bot/worker-native-js-eval"));
  const { interceptUnhandledRejections }: {
    /** 使用 SDK 求值器自身声明的拦截器签名，避免加载工具包实现源码类型。 */
    interceptUnhandledRejections: Parameters<typeof startJsEvalProcess>[1];
  } = require("@oh-my-pi/pi-utils/postmortem.js");
  const { promise: disconnected, resolve: shutdown } = Promise.withResolvers<void>();
  process.once("disconnect", shutdown);
  startJsEvalProcess({
    send(message) {
      if (!process.send || !process.connected) {
        shutdown();
        return;
      }
      try {
        process.send(message);
      } catch (error) {
        // 通道尚连通时由当前单元处理序列化错误，不丢失整个内核。
        if (process.connected) throw error;
        shutdown();
      }
    },
    onMessage(handler) {
      const receive = (message: Parameters<typeof handler>[0]): void => handler(message);
      process.on("message", receive);
      return () => { process.off("message", receive); };
    },
  }, interceptUnhandledRejections);

  if (!process.connected || (process.platform === "win32" && process.ppid <= 0)) shutdown();
  else if (process.ppid > 0) startParentWatchdog(process.ppid);

  const keepalive = setInterval(() => {}, 2 ** 30);
  try {
    await disconnected;
  } finally {
    clearInterval(keepalive);
  }
  // 与 SDK 父端的硬停止一致：断连后不运行内核或原生扩展的终结器。
  process.kill(process.pid, "SIGKILL");
}
