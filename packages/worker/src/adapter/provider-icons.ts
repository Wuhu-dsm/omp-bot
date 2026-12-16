/** 只在配置进程读取头像，渲染进程不接触用户图片路径。 */
import { readFile, stat } from 'node:fs/promises';
import {
  configuredProviderIconValue, isImagePath, providerIconPng, showProviderIconsFrom, ternLogo, TERN_LOGOS,
} from '@oh-my-pi/pi-coding-agent/config/provider-icons';
import type { ProviderCatalog } from '@omp-bot/protocol';

// 与原生图标选择器一致，不能把未知配置文本直接透传给界面。
const glyphs = new Set([
  'cpu', 'brain', 'sparkle', 'bolt', 'flame', 'star', 'diamond', 'sun', 'moon', 'globe', 'server', 'database',
  'cube', 'box', 'code', 'terminal', 'rocket', 'shield', 'key-round', 'wrench', 'gauge', 'compass', 'eye', 'bug',
]);

async function resolveIcon(value: string) {
  if (glyphs.has(value)) return value;
  if (value.startsWith('provider:')) return TERN_LOGOS.includes(value.slice(9)) ? value : undefined;
  if (!isImagePath(value) || /^[\\/]{2}/.test(value)) return;
  try {
    const info = await stat(value);
    if (!info.isFile() || info.size > 4 * 1024 * 1024) return;
    const png = await providerIconPng(await readFile(value));
    return `data:image/png;base64,${Buffer.from(png.buffer, png.byteOffset, png.byteLength).toString('base64')}`;
  } catch {
    // 文件可能已移除或无法解码，不影响供应商的登录与发现。
    return;
  }
}

/** 在本次目录或用量快照内复用已解析图片，统一校验配置覆盖。 */
export function providerIconOverrides(configPath: string) {
  showProviderIconsFrom(configPath);
  const resolved = new Map<string, Promise<string | undefined>>();
  return (id: string, target = id) => {
    const value = configuredProviderIconValue(id) ?? (target !== id ? configuredProviderIconValue(target) : undefined);
    if (!value) return;
    let icon = resolved.get(value);
    if (!icon) {
      icon = resolveIcon(value);
      resolved.set(value, icon);
    }
    return icon;
  };
}

/** 沿用注册表发布的 models.yml 配置和原生别名。 */
export async function applyProviderIcons(directory: Pick<ProviderCatalog, 'brands' | 'configured'>, configPath: string) {
  const override = providerIconOverrides(configPath);
  for (const brand of directory.brands) {
    const { id, target } = brand.entries[0]!;
    const logo = brand.entries.length > 1 && brand.title === 'OpenAI' ? 'provider:openai' : ternLogo(id) ?? ternLogo(target);
    brand.icon = await override(id, target) ?? logo;
  }
  for (const item of directory.configured) item.icon = await override(item.id) ?? ternLogo(item.id);
}
