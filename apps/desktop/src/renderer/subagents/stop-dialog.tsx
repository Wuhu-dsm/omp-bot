/** 子代理含活跃下级时的停止二次确认弹窗。 */
import { useRef } from 'react';
import { Dialog } from '../components/ui';
import type { AgentView } from './model';
import {
  SA_CONFIRM,
  SA_CONFIRM_ACTIONS,
  SA_CONFIRM_BTN,
  SA_CONFIRM_DANGER,
  SA_CONFIRM_DESC,
  SA_CONFIRM_OVERLAY,
  SA_CONFIRM_TITLE,
} from './styles';

/** 有活跃下级时要求用户明确确认仅停止目标代理。 */
export function SubagentStopDialog({ count, agent, valid, close, stop, restore }: {
  /** 用户明确选中的代理。 */ agent?: AgentView;
  /** 可受影响的活跃下级数。 */ count: number;
  /** 等待用户确认时实例仍可停止。 */ valid: boolean;
  /** 不发出停止命令。 */ close(): void;
  /** 只停止指定的实例。 */ stop(): void;
  /** 恢复打开弹窗时的焦点。 */ restore(): void;
}) {
  const fallback = useRef<HTMLButtonElement>(null);
  return <Dialog.Root open={Boolean(agent)} onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className={SA_CONFIRM_OVERLAY} />
      <Dialog.Content className={SA_CONFIRM} onOpenAutoFocus={event => {
        event.preventDefault();
        fallback.current?.focus();
      }} onCloseAutoFocus={event => {
        event.preventDefault();
        restore();
      }}>
        <Dialog.Title className={SA_CONFIRM_TITLE}>停止此代理</Dialog.Title>
        <Dialog.Description className={SA_CONFIRM_DESC}>{valid
          ? `「${agent?.name}」还有 ${count} 个活跃下级。停止可能中断它负责的任务；不会向其他代理发送停止请求。`
          : '此代理的控制状态已变化，当前不能停止。'}</Dialog.Description>
        <div className={SA_CONFIRM_ACTIONS}>
          <button ref={fallback} type="button" className={SA_CONFIRM_BTN} onClick={close}>取消</button>
          <button type="button" disabled={!valid} className={SA_CONFIRM_DANGER} onClick={stop}>确认停止</button>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
