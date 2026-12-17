/** 输入框与用户气泡共用的斜杠指令内联解析与展示组件（图标 + 加粗中文指令名）。 */
import { Clock, Compass, Crosshair, Lightbulb, Target, X } from 'lucide-react';
import {
  WF_BUBBLE_SLASH_CLASS,
  WF_SLASH_CHIP_CLASS,
  WF_SLASH_CHIP_CLEAR_CLASS,
} from './styles';

/** 支持内联徽标渲染的斜杠指令标识。 */
export type InlineSlashCommand = 'goal' | 'guided-goal' | 'precise' | 'plan' | 'schedule';

/** 解析出的前导斜杠指令与剩余正文。 */
export interface ParsedSlashPrefix {
  /** 命中的规范指令名。 */ command: InlineSlashCommand;
  /** 规范指令中文展示名。 */ label: string;
  /** 去除前导指令及分隔空白后的剩余正文。 */ rest: string;
  /** 原始文本中被指令及分隔空白占据的前缀长度。 */ prefixLength: number;
}

const SLASH_META: Readonly<Record<InlineSlashCommand, { /** 中文展示名。 */ label: string }>> = {
  goal: { label: '目标' },
  'guided-goal': { label: '引导目标' },
  precise: { label: '精准' },
  plan: { label: '计划' },
  schedule: { label: '定时' },
};

const COMPOSER_PREFIX_RE = /^(\s*)\/(goal|guided-goal|precise|plan|schedule)([ \t]+)([\s\S]*)$/u;
const BUBBLE_PREFIX_RE = /^(\s*)\/(goal|guided-goal|precise|plan|schedule)(?:([ \t]+)([\s\S]*))?$/u;

/** 解析文本开头是否命中受支持的斜杠指令；输入框模式要求键入空格后才转为芯片，气泡模式允许无参命中。 */
export function parseLeadingSlashToken(text: string, mode: 'composer' | 'bubble'): ParsedSlashPrefix | undefined {
  const match = (mode === 'composer' ? COMPOSER_PREFIX_RE : BUBBLE_PREFIX_RE).exec(text);
  if (!match) return undefined;
  const command = match[2] as InlineSlashCommand;
  const rest = match[4] ?? '';
  const prefixLength = (match[1]?.length ?? 0) + 1 + command.length + (match[3]?.length ?? 0);
  return { command, label: SLASH_META[command].label, rest, prefixLength };
}

/** 渲染对应指令的统一 Lucide 矢量图标。 */
export function SlashTokenIcon({ command, size = 14 }: { /** 指令标识。 */ command: InlineSlashCommand; /** 图标像素尺寸。 */ size?: number }) {
  switch (command) {
    case 'goal': return <Target size={size} strokeWidth={2} aria-hidden="true" />;
    case 'guided-goal': return <Compass size={size} strokeWidth={2} aria-hidden="true" />;
    case 'precise': return <Crosshair size={size} strokeWidth={2} aria-hidden="true" />;
    case 'plan': return <Lightbulb size={size} strokeWidth={2} aria-hidden="true" />;
    case 'schedule': return <Clock size={size} strokeWidth={2} aria-hidden="true" />;
  }
}

/** 输入框首部内联指令徽标（支持点击 × 或在光标 0 位置退格移除）。 */
export function ComposerSlashChip({ command, label, onClear }: {
  /** 命中的指令标识。 */ command: InlineSlashCommand;
  /** 指令中文名称。 */ label: string;
  /** 清除指令前缀回调。 */ onClear(): void;
}) {
  return <span className={WF_SLASH_CHIP_CLASS} data-slash-chip={command}>
    <SlashTokenIcon command={command} size={14} />
    <span>{label}</span>
    <button type="button" className={WF_SLASH_CHIP_CLEAR_CLASS} aria-label={`移除${label}指令`} title="移除指令" onClick={onClear}>
      <X size={11} aria-hidden="true" />
    </button>
  </span>;
}

/** 对话流用户气泡中的同款内联指令徽标。 */
export function BubbleSlashToken({ command, label }: {
  /** 命中的指令标识。 */ command: InlineSlashCommand;
  /** 指令中文名称。 */ label: string;
}) {
  return <span className={WF_BUBBLE_SLASH_CLASS} data-bubble-slash={command}>
    <SlashTokenIcon command={command} size={14} />
    <strong>{label}</strong>
  </span>;
}
