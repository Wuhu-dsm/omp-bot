import type { SandboxElectron } from "./bridge.js";
import { exposeWorkbench } from "./workbench.js";

// 构建器通过 Electron 沙箱的 require 注入，只使用声明中的能力。
declare const sandboxElectron: SandboxElectron;

exposeWorkbench(sandboxElectron.contextBridge, sandboxElectron.ipcRenderer);
