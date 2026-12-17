/** 共用输入器弹层：贴靠触发器，保留菜单内键盘操作和原位归焦。 */
import { Check, ChevronDown, Search } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ComponentPropsWithoutRef, KeyboardEvent, ReactNode } from 'react';
import { Popover, Tooltip } from '../components/ui';
import { cn } from '../lib/cn';
import {
  cpChoiceButtonClass,
  cpChoiceSubtitleClass,
  cpControlBaseClass,
  cpControlKindClasses,
  cpDownIconClass,
  cpFilterClass,
  cpFilterIconClass,
  cpFilterInputClass,
  cpIconClass,
  cpMenuBaseClass,
  cpMenuKindClasses,
  cpMenuLabelClass,
  cpTickIconClass,
} from './composer.styles';

export type PickerKind = 'host' | 'projects' | 'branches' | 'models' | 'permissions' | 'plan' | 'context';
export interface Menus {
  /** 同一输入器仅展开一个弹层。 */ current: PickerKind | null;
  /** 切换弹层；空值表示关闭。 */ set(value: PickerKind | null): void;
}
interface PickerProps {
  /** 原型控件标识。 */ id: string;
  /** 弹层、触发器的无障碍名称。 */ label: string;
  /** 触发器上显示的提示。 */ hint?: string;
  /** 原型样式所用的面板类别。 */ kind: PickerKind;
  /** 当前输入器的互斥弹层状态。 */ menus: Menus;
  /** 右对齐末端工具栏。 */ alignEnd?: boolean;
  /** 进入时重置面板内部导航。 */ onOpen?: () => void;
  /** 面板可优先处理 Esc，如列表回到等级。 */ onEscape?: (event: KeyboardEvent | globalThis.KeyboardEvent) => void;
  /** 面板当前的附加样式。 */ className?: string;
  /** 工具按钮内容。 */ trigger: ReactNode;
  /** 透传触发器的状态，不改变其名称或原有交互。 */
  triggerProps?: Pick<ComponentPropsWithoutRef<'button'>, 'disabled' | 'aria-description'> & { [attribute: `data-${string}`]: string | undefined };
  /** 面板内容及提交后关闭的回调。 */ children: (close: () => void) => ReactNode;
}

/** 在原型上浮位置呈现受控的非模态弹层。 */
export function Picker({ id, label, hint, kind, menus, alignEnd, onOpen, onEscape, className, trigger, triggerProps, children }: PickerProps) {
  return <Popover.Root open={menus.current === kind} onOpenChange={(open) => {
    if (open) onOpen?.();
    if (open || menus.current === kind) menus.set(open ? kind : null);
  }}>
    <Tooltip text={hint ?? label}>
      <Popover.Trigger asChild><button type="button" className={cn(cpControlBaseClass, cpControlKindClasses[kind])} id={id} aria-label={label} {...triggerProps}>{trigger}</button></Popover.Trigger>
    </Tooltip>
    <Popover.Portal>
      <Popover.Content className={cn(cpMenuBaseClass, cpMenuKindClasses[kind], className)}
        aria-label={label} side="top" sideOffset={7} align={alignEnd ? 'end' : 'start'} collisionPadding={10}
        onEscapeKeyDown={(event) => {
          if (event.isComposing || event.keyCode === 229) event.preventDefault();
          else onEscape?.(event);
        }}
        onOpenAutoFocus={(event) => {
          const panel = event.currentTarget as HTMLElement;
          const target = panel.querySelector<HTMLElement>('[data-cp-autofocus]') ??
            panel.querySelector<HTMLElement>('button[aria-pressed=true]:enabled, button:enabled, input');
          if (target) {
            event.preventDefault();
            target.focus({ preventScroll: true });
          }
        }} onKeyDown={navigate}>
        {children(() => menus.set(null))}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

function navigate(event: KeyboardEvent<HTMLDivElement>) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
  const { target, key, currentTarget } = event;
  if (!(target instanceof HTMLElement) || target.matches('[type=range]')) return;
  const search = target.matches('[type=search]');
  if (key === 'Enter' && search) {
    event.preventDefault();
    if (!event.repeat) currentTarget.querySelector<HTMLButtonElement>('.cp-list button:enabled')?.click();
    return;
  }
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key) ||
      (search || target.matches('[role=tab]')) && (key === 'Home' || key === 'End')) return;
  const controls = [...currentTarget.querySelectorAll<HTMLElement>('input, button:enabled')].filter((el) => el.tabIndex >= 0);
  if (!controls.length) return;
  event.preventDefault();
  const index = controls.indexOf(target);
  const next = key === 'Home' ? 0 : key === 'End' ? controls.length - 1 :
    (index + (key === 'ArrowDown' ? 1 : index < 0 ? 0 : -1) + controls.length) % controls.length;
  controls[next]?.focus();
}

/** 与原型相同的行尾展开符号。 */
export function Down() {
  return <ChevronDown className={cpDownIconClass} aria-hidden="true" />;
}

interface ChoiceProps {
  /** 可定位的选项值。 */ value: string;
  /** 主标签。 */ label: string;
  /** 当前选项是否生效。 */ selected?: boolean;
  /** 可选的辅助说明。 */ subtitle?: string;
  /** 选项图标。 */ icon?: LucideIcon;
  /** 只读选项不接收点击。 */ disabled?: boolean;
  /** 确认选项。 */ onChoose?: () => void;
}

/** 为项目、权限和工作树复用同一个选择行。 */
export function Choice({ value, label, selected = false, subtitle, icon: Icon, disabled, onChoose }: ChoiceProps) {
  return <button type="button" className={cpChoiceButtonClass} data-choice={value} aria-pressed={selected} disabled={disabled} onClick={onChoose}>
    {Icon && <Icon className={cpIconClass} aria-hidden="true" />}
    <span className={cpMenuLabelClass}>{label}{subtitle && <small className={cpChoiceSubtitleClass} title={subtitle}>{subtitle}</small>}</span>
    {selected && <Check className={cpTickIconClass} aria-hidden="true" />}
  </button>;
}

/** 同一弹层中搜索、替换结果时保留当前输入节点。 */
export function Filter({ id, label, value, set }: {
  /** 唯一输入标识。 */ id: string;
  /** 搜索用途。 */ label: string;
  /** 当前关键词。 */ value: string;
  /** 更新关键词。 */ set(value: string): void;
}) {
  return <label className={cpFilterClass}><Search className={cpFilterIconClass} aria-hidden="true" />
    <input type="search" className={cpFilterInputClass} id={id} aria-label={label} placeholder={label} autoComplete="off" data-cp-autofocus
      value={value} onChange={(event) => set(event.currentTarget.value)} />
  </label>;
}
