import { maybeDispatchInternalWorker } from "../worker-host.ts";

// 与正式单文件 Worker 共用同步收件箱和官方选择器派发。
const argv = process.argv.slice(2);
const dispatched = maybeDispatchInternalWorker(argv);
if (dispatched) {
  await dispatched;
} else {
  if (argv[0] !== "verify" || !Bun.isMainThread) throw new Error("未识别的验收进程选择器");
  const { verify } = await import("./eval-isolation-probe.mjs");
  const result = await verify(argv[1]);
  process.stdout.write(`M2S15_EVAL_ISOLATION ${JSON.stringify(result)}\n`);
  process.exitCode = result.passed ? 0 : 1;
}
