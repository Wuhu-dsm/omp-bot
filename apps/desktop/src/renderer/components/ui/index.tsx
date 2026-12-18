/** shadcn/ui 的 Radix 原语与窗口级 Sonner 容器统一消费工作台主题。 */
import type { ReactElement, ReactNode } from 'react';
import { Tooltip as Primitive } from 'radix-ui';
import { Toaster, toast } from 'sonner';
import { cn } from '../../lib/cn';
import { GLASS_BUBBLE_CLASS } from '../../lib/glass.styles';
export { Dialog, HoverCard, Popover, DropdownMenu } from 'radix-ui';
export { LoadingState, type LoadingStateProps, type LoadingStateVariant } from './loading';

interface TipProps {
  /** 提示内容。 */ text: string;
  /** 可选快捷键。 */ shortcut?: string;
  /** 具名触发控件。 */ children: ReactElement;
}

const TOOLTIP_CLASS = cn(
  'desktop-tip z-[200] text-[var(--popover-foreground)]',
  GLASS_BUBBLE_CLASS,
  'border border-border-popover font-sans font-normal text-[length:var(--text-xs)] leading-[1.5]',
  'rounded-[12px] py-[5px] px-[9px] max-w-[min(360px,90vw)] [overflow-wrap:anywhere]',
);

const TOOLTIP_KBD_CLASS = '[font:inherit] ml-2 text-ink-muted';

const TOAST_MESSAGE_CLASS = cn(
  'desktop-message z-[200]! text-[var(--popover-foreground)]!',
  'bg-[color-mix(in_srgb,var(--surface-popover)_32%,transparent)]! backdrop-blur-[24px]! backdrop-saturate-[170%]!',
  'motion-reduce:bg-[color-mix(in_srgb,var(--surface-popover)_62%,transparent)]! motion-reduce:backdrop-blur-[8px]!',
  'border! border-solid! border-[rgb(255_255_255/0.28)]! shadow-[inset_0_1px_0_rgb(255_255_255/0.4)]!',
  'font-sans! font-normal! text-[length:var(--text-sm)]! leading-[1.5]! rounded-[14px]!',
);

/** 使用原按钮而不增加外层节点，避免改变焦点和排版。 */
export function Tooltip({ text, shortcut, children }: TipProps) {
  return <Primitive.Root>
    <Primitive.Trigger asChild>{children}</Primitive.Trigger>
    <Primitive.Portal>
      <Primitive.Content sideOffset={6} collisionPadding={8} className={TOOLTIP_CLASS}>
        {text}{shortcut && <kbd className={TOOLTIP_KBD_CLASS}>{shortcut}</kbd>}
      </Primitive.Content>
    </Primitive.Portal>
  </Primitive.Root>;
}

/** 非模态反馈不抢焦点，不持久化。 */
export const message = { info: toast.info, warning: toast.warning, success: toast.success, error: toast.error, dismiss: toast.dismiss };

/** 切换主题不重建弹层或消息队列。 */
export function SystemUI({ children, theme }: {
  /** 应用内容。 */ children: ReactNode;
  /** 用户偏好。 */ theme: 'dark' | 'light';
}) {
  return <Primitive.Provider delayDuration={450} skipDelayDuration={120}>
    {children}
    <Toaster containerAriaLabel="工作台消息" theme={theme} position="top-center" duration={2800}
      offset={{ top: 46 }} mobileOffset={{ top: 46 }} visibleToasts={2} expand
      toastOptions={{ className: TOAST_MESSAGE_CLASS }} />
  </Primitive.Provider>;
}
