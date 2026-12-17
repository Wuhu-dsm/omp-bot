/** shadcn/ui 的 Radix 原语与窗口级 Sonner 容器统一消费工作台主题。 */
import type { ReactElement, ReactNode } from 'react';
import { Tooltip as Primitive } from 'radix-ui';
import { Toaster, toast } from 'sonner';
export { Dialog, HoverCard, Popover, DropdownMenu } from 'radix-ui';
export { LoadingState, type LoadingStateProps, type LoadingStateVariant } from './loading';

interface TipProps {
  /** 提示内容。 */ text: string;
  /** 可选快捷键。 */ shortcut?: string;
  /** 具名触发控件。 */ children: ReactElement;
}

/** 使用原按钮而不增加外层节点，避免改变焦点和排版。 */
export function Tooltip({ text, shortcut, children }: TipProps) {
  return <Primitive.Root>
    <Primitive.Trigger asChild>{children}</Primitive.Trigger>
    <Primitive.Portal>
      <Primitive.Content sideOffset={6} collisionPadding={8} className="desktop-tip">
        {text}{shortcut && <kbd>{shortcut}</kbd>}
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
      toastOptions={{ className: 'desktop-message' }} />
  </Primitive.Provider>;
}
