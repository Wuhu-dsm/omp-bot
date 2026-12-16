/** Tiny 推理子进程使用锁定版 SDK 的标准输入输出协议。 */
declare module "@omp-bot/worker-native-tiny" {
  /** 读取模型配置并开始处理 stdin 帧。 */
  export function startTinyWorkerFromEnvironment(): Promise<void>;
}

/** 本地语音子进程使用锁定版 SDK 的帧协议。 */
declare module "@omp-bot/worker-native-tts" {
  /** 按原生 speech 协议处理 stdin 帧。 */
  export function runTtsWorker(): Promise<void>;
}
