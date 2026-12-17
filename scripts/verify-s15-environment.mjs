/** S1.5 编译态验收共用的最小运行环境。 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isolatedPath, stageNatives, tempBase } from './verification-platform.mjs';

/** 仅继承系统必需变量；用户目录、SDK 配置、缓存和守护目录均归当前场景。 */
export async function verificationEnv(root) {
  const env = process.platform === 'win32' ? Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(pathext|systemroot|systemdrive|windir|comspec|programfiles(?:\(x86\))?|programw6432|number_of_processors|processor_architecture)$/i.test(name))) : {};
  Object.assign(env, { PATH: isolatedPath(), TEMP: tempBase, TMP: tempBase, TMPDIR: tempBase });
  for (const [name, folder] of Object.entries({ HOME: 'home', USERPROFILE: 'home', APPDATA: 'appdata',
    LOCALAPPDATA: 'localappdata', XDG_CONFIG_HOME: 'config', XDG_CACHE_HOME: 'cache', XDG_DATA_HOME: 'data',
    XDG_STATE_HOME: 'state', XDG_RUNTIME_DIR: 'runtime', PI_CODING_AGENT_DIR: 'agent' })) {
    env[name] = join(root, folder);
    await mkdir(env[name], { recursive: true });
  }
  env.OMP_DAEMON_DIR = join(root, 'daemon');
  env.PI_NATIVES_DIR = await stageNatives(root);
  return env;
}
