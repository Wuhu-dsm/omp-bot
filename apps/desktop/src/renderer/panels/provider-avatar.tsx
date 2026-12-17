/** 品牌卡片和已配置列表共用展示规则，头像只作装饰，名称由相邻文字提供。 */
import {
  Box, Boxes, Brain, Bug, Code, Compass, Cpu, Database, Diamond, Eye, Flame, Gauge, Globe, KeyRound,
  Moon, Rocket, Server, Shield, Sparkle, Star, Sun, Terminal, Wrench, Zap, type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { PROVIDER_AVATAR, PROVIDER_AVATAR_IMG } from './provider-settings.styles';

const glyphs = new Map<string, LucideIcon>(Object.entries({
  cpu: Cpu, brain: Brain, sparkle: Sparkle, bolt: Zap, flame: Flame, star: Star, diamond: Diamond, sun: Sun,
  moon: Moon, globe: Globe, server: Server, database: Database, cube: Box, box: Boxes, code: Code, terminal: Terminal,
  rocket: Rocket, shield: Shield, 'key-round': KeyRound, wrench: Wrench, gauge: Gauge, compass: Compass, eye: Eye, bug: Bug,
}));
const raster = new Set(['aiand', 'arkanecloud', 'bifrost', 'charm-hyper', 'coreweave', 'gigachat', 'gmi-cloud', 'umans', 'wafer-serverless']);

function imageSource(icon: string) {
  if (icon.startsWith('data:image/png;base64,')) return icon;
  const key = /^provider:([a-z0-9-]+)$/.exec(icon)?.[1];
  if (key) return `./provider-logos/${key}.${raster.has(key) ? 'png' : 'svg'}`;
}

/** 仅允许随包图片或配置进程归一化的 PNG；损坏的图片不显示破图占位。 */
export function ProviderAvatar({ icon = '', name }: {
  /** 配置进程解析出的图标。 */ icon?: string;
  /** 缺图时取首字母的显示名称。 */ name: string;
}) {
  const [failed, setFailed] = useState<string>();
  const Glyph = glyphs.get(icon);
  const src = imageSource(icon);
  const [initial] = name;
  return <span className={PROVIDER_AVATAR} aria-hidden="true">
    {Glyph ? <Glyph /> : src && src !== failed
      ? <img className={PROVIDER_AVATAR_IMG} src={src} alt="" draggable={false} onError={() => setFailed(src)} />
      : initial?.toUpperCase()}
  </span>;
}
