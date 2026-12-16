/** 停驻区复用图标操作和只读命令标色。 */
import { Fragment } from 'react';
import type { ButtonHTMLAttributes } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { Answer, UiResponseBody } from '../model';
import { Tooltip } from '../components/ui';

export type Reply = (response: UiResponseBody, rows: Answer[]) => void;

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** 朗读和悬停提示。 */ label: string;
  /** 操作图标。 */ icon: LucideIcon;
  /** 图标大小。 */ size?: number;
}

/** 停驻区沿用原型行内按钮尺寸和应用工具提示。 */
export function IconButton({ label, icon: Icon, size = 16, ...props }: IconButtonProps) {
  return <Tooltip text={label}><button type="button" className="dk-icon" aria-label={label} {...props}>
    <Icon size={size} aria-hidden="true" />
  </button></Tooltip>;
}

/** 只为显示分词，不解释或执行命令。 */
export function Command({ command, cwd }: { /** 原始命令。 */ command: string; /** 工作目录。 */ cwd?: string }) {
  const tokens = command.match(/"[^"]*"|'[^']*'|&&|\|\||[;|]|\s+|[^\s;&|]+|./g) ?? [];
  let first = true;
  return <code className="qa-code" title={cwd ? `工作目录　${cwd}` : undefined}>{tokens.map((token, index) => {
    if (!token.trim()) return <Fragment key={index}>{token}</Fragment>;
    const operator = /^[;&|]/.test(token);
    const kind = operator ? 'op' : /^["']/.test(token) ? 'str' : first ? 'cmd' : '';
    first = operator;
    if (kind) return <span key={index} className={`dk-${kind}`}>{token}</span>;
    const flags = token.match(/^-+/)?.[0];
    return <Fragment key={index}>{flags ? <><span className="dk-op">{flags}</span>{token.slice(flags.length)}</> : token}</Fragment>;
  })}</code>;
}
