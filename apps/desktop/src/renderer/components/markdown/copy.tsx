import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Link2, X } from 'lucide-react';
import { primaryShortcut } from '../../shortcuts';
import { Dialog, Tooltip } from '../ui';
import { COPY_CLOSE, COPY_DIALOG, COPY_OVERLAY, STREAM_NOTICE } from './styles';

interface CopyProps {
  /** 操作与无障碍名称。 */ label: string;
  /** 按需读取原文，避免流式更新时生成不使用的副本。 */ text: () => string;
  /** 按钮样式类。 */ className?: string;
  /** 供输出面板定位复制入口。 */ kind?: string;
  /** 在图标旁显示操作名。 */ showLabel?: boolean;
}

/** 优先通过桌面主进程原生写入系统剪贴板；非桌面环境回退到浏览器剪贴板接口。 */
export async function writeClipboardText(value: string) {
  if (typeof window !== 'undefined' && window.ompDesktop?.window?.copyText) {
    await window.ompDesktop.window.copyText(value);
    return;
  }
  await navigator.clipboard.writeText(value);
}

/** 只复制调用方提供的原文。剪贴板不可用时选中原文，供手动复制。 */
export function CopyButton({ label, text, className, kind, showLabel }: CopyProps) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState<string>();
  const trigger = useRef<HTMLButtonElement>(null);
  const source = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    const value = text();
    try {
      await writeClipboardText(value);
    } catch {
      if (trigger.current) setManual(value);
      return;
    }
    if (!trigger.current) return;
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1400);
  }

  const name = copied ? '已复制' : label;
  return <>
    <Tooltip text={name}>
      <button ref={trigger} type="button" className={className} data-copy={kind}
        data-feedback={copied ? 'ok' : undefined} aria-label={name} onClick={copy}>
        {copied ? <Check size={15} /> : kind === 'path' ? <Link2 size={15} /> : <Copy size={15} />}{showLabel && name}
      </button>
    </Tooltip>
    {copied && <span className={STREAM_NOTICE} role="status">已复制</span>}
    <Dialog.Root open={manual !== undefined} onOpenChange={open => { if (!open) setManual(undefined); }}>
      <Dialog.Portal>
        <Dialog.Overlay className={COPY_OVERLAY} />
        <Dialog.Content className={COPY_DIALOG} onOpenAutoFocus={event => {
          event.preventDefault();
          source.current?.focus();
          source.current?.select();
        }} onCloseAutoFocus={event => {
          event.preventDefault();
          trigger.current?.focus({ preventScroll: true });
        }}>
          <Dialog.Title>手动复制</Dialog.Title>
          <Dialog.Description>未能写入剪贴板。原文已选中，可按 {primaryShortcut('C')} 复制。</Dialog.Description>
          <textarea ref={source} value={manual ?? ''} readOnly aria-label="待复制的原文" />
          <Dialog.Close type="button" aria-label="关闭手动复制" className={COPY_CLOSE}><X size={16} /></Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}
