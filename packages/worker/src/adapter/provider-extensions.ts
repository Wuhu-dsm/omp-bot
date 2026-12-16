/** 仅借用 OMP 的扩展发现和供应商注册，不把扩展实例交给会话运行器。 */
import type { ModelRegistry, Settings } from "@oh-my-pi/pi-coding-agent";
import {
  discoverSessionExtensionPaths, loadTrustedSessionExtensions, resolveTrustedExtensionPaths,
} from "@oh-my-pi/pi-coding-agent/extensibility/extensions/session-discovery";
import { EventBus } from "@oh-my-pi/pi-coding-agent/utils/event-bus";
import { getAgentDir, setAgentDir } from "@oh-my-pi/pi-utils/dirs";

/** 按原生顺序列出可授权的规范文件路径。只扫描，不导入模块或绑定钩子。 */
export async function providerExtensions(cwd: string, agentDir: string, settings: Settings): Promise<string[]> {
  if (getAgentDir() !== agentDir) setAgentDir(agentDir);
  const discovered = await discoverSessionExtensionPaths({ includeAmbientHooks: false }, cwd, settings);
  const candidates = new Set<string>();
  for (const path of discovered) {
    try {
      const [canonical] = resolveTrustedExtensionPaths([path]);
      candidates.add(canonical);
    } catch {
      // SDK 允许设置引用尚未存在的入口；没有可核准的模块文件就不展示。
    }
  }
  return [...candidates];
}

/** 只加载当前工作区的已授权模块，按原生顺序注册并返回去重后的供应商标识。 */
export async function registerProviderExtensions(
  registry: ModelRegistry, settings: Settings, cwd: string, agentDir: string, paths: readonly string[],
): Promise<string[]> {
  if (paths.length === 0) {
    registry.syncExtensionSources([]);
    return [];
  }
  const approved = new Set(paths);
  const selected = (await providerExtensions(cwd, agentDir, settings)).filter(path => approved.delete(path));
  if (approved.size > 0) {
    registry.syncExtensionSources([]);
    throw new Error("已授权的供应商插件不再是当前工作区的候选文件，请重新确认");
  }
  try {
    const canonical = resolveTrustedExtensionPaths(selected);
    // 一旦确认的路径指向了另一文件，不把原授权转移给新目标。
    if (canonical.some((path, i) => path !== selected[i])) throw new Error();
    const result = await loadTrustedSessionExtensions({ additionalExtensionPaths: canonical }, cwd, new EventBus());
    if (result.errors.length > 0) throw new Error();
    const sources = result.extensions.map(extension => extension.path);
    registry.syncExtensionSources(sources);
    registry.clearSourceRegistrations(sources);
    const providers = new Set<string>();
    for (const { name, config, sourceId } of result.runtime.pendingProviderRegistrations) {
      registry.registerProvider(name, config, sourceId);
      providers.add(name);
    }
    return [...providers];
  } catch {
    registry.syncExtensionSources([]);
    // 模块错误可包含凭据或项目私有信息，不能传入设置页面。
    throw new Error("无法加载已授权的供应商插件，请检查插件或撤销授权");
  }
}
