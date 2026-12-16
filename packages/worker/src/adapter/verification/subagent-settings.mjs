/** 保留评审入口；设置行为由正式 Worker 共用，只有显式授权的草稿可生成。 */
import { homedir } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';

/** 导入 SDK 前核对原型子进程隔离，拒绝页面提供目录。 */
export async function openSubagentSettings({ cwd, agentDir, allowGeneration = false }) {
  const env = process.env;
  if (![cwd, agentDir, env.HOME, env.USERPROFILE, env.PI_CODING_AGENT_DIR].every(path => path && isAbsolute(path)) ||
      relative(resolve(env.HOME), resolve(env.USERPROFILE)) || relative(resolve(env.HOME), homedir()) ||
      relative(resolve(agentDir), resolve(env.PI_CODING_AGENT_DIR)) || relative(resolve(cwd), process.cwd())) {
    throw new Error('子代理设置必须在独立的原型进程和配置目录中打开。');
  }
  // SDK 在导入时初始化进程目录，必须晚于原型宿主的 HOME 隔离检查。
  const { requestAgentSettings } = await import('../agent-settings.ts');
  return change => requestAgentSettings({ cwd, agentDir, allowGeneration }, change);
}
