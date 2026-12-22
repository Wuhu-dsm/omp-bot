import path from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserWindow, WebPreferences } from "electron";

export interface WindowHardeningOptions {
  readonly allowedRendererOrigin?: string | null;
  readonly allowedRendererDir?: string | null;
}

export function createSecureWebPreferences(preloadPath: string): WebPreferences {
  return {
    preload: preloadPath,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
  };
}

function isInsideDirectory(dirPath: string, candidatePath: string): boolean {
  const relative = path.relative(path.resolve(dirPath), path.resolve(candidatePath));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function isAllowedNavigationUrl(
  rawUrl: string,
  options: WindowHardeningOptions,
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (options.allowedRendererOrigin && parsed.origin === options.allowedRendererOrigin) {
    return true;
  }

  if (parsed.protocol === "file:" && options.allowedRendererDir) {
    try {
      const targetPath = fileURLToPath(parsed);
      return isInsideDirectory(options.allowedRendererDir, targetPath);
    } catch {
      return false;
    }
  }

  return false;
}

export function hardenWindow(
  win: BrowserWindow,
  options: WindowHardeningOptions = {},
): void {
  const { webContents } = win;

  webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  webContents.on("will-navigate", (event, url) => {
    if (!isAllowedNavigationUrl(url, options)) {
      event.preventDefault();
    }
  });

  webContents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });

  webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false);
  });

  webContents.session.setPermissionCheckHandler(() => false);
}
