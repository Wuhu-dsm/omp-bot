/** 生产入口：SDK 在配置预检前不能有任何模块副作用。 */
import { runWorker } from "./worker-host.js";

runWorker(async () => (await import("./sdk-adapter.js")).createManagedAgent);
