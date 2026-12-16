/** 通知来源、任务栏分组和重新启动入口共用同一个 Windows 应用身份。 */
import { app, shell, type BrowserWindow } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const appName = 'omp-bot';
export const appIcon = join(app.getAppPath(), 'assets', 'omp-bot.ico');

/** Windows 从开始菜单快捷方式解析通知来源，不能用开发宿主 electron.exe 作为身份。 */
export function bindTaskbar(win: BrowserWindow) {
  if (process.platform !== 'win32') return;
  const target = process.execPath;
  // 本地宿主改名后也会被判断为已打包；默认加载器仍需工作台目录参数。
  const args = process.defaultApp ? `"${app.getAppPath()}"` : '';
  win.setAppDetails({
    appId: appName, appIconPath: appIcon, relaunchDisplayName: appName,
    relaunchCommand: args ? `"${target}" ${args}` : `"${target}"`,
  });

  // 离屏验收使用相同的原生快捷方式 API，但绝不写入用户的开始菜单。
  const programs = win.webContents.isOffscreen() ? app.getPath('userData')
    : join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  const path = join(programs, `${appName}.lnk`);
  try {
    const link = existsSync(path) ? shell.readShortcutLink(path) : undefined;
    if (link && link.appUserModelId !== appName) return;
    if (link && link.target === target && link.args === args && link.icon === appIcon && link.iconIndex === 0) return;
    if (!shell.writeShortcutLink(path, link ? 'update' : 'create', {
      target, args, appUserModelId: appName, icon: appIcon, iconIndex: 0,
    })) console.warn('无法注册 omp-bot 通知来源');
  } catch (error) {
    // 开始菜单可能受组织策略限制，不能因此阻止打开工作台。
    console.warn('无法访问 omp-bot 快捷方式', error);
  }
}
