/** 全局暂停顶部 NoticeBar 与底栏停止旁独立暂停/继续按钮。 */
import { Pause, Play } from 'lucide-react';
import { Tooltip } from '../components/ui';
import type { Chat } from '../model';
import { useWorkbench } from '../store';
import {
  CP_PAUSE_BTN_CLASS,
  WF_PAUSE_BADGE_CLASS,
  WF_PAUSE_DESC_CLASS,
  WF_PAUSE_NOTICE_CLASS,
} from './styles';

/** 仅当当前会话处于全局暂停态时，在会话顶部展示单行醒目 NoticeBar。 */
export function PauseNoticeBar({ chat }: { /** 当前前台会话。 */ chat: Chat }) {
  if (!chat.agentPause?.paused) return null;
  return <div className={WF_PAUSE_NOTICE_CLASS} data-pause-noticebar="" role="status" aria-live="polite">
    <span className={WF_PAUSE_BADGE_CLASS}><Pause size={12} fill="currentColor" aria-hidden="true" />已全局暂停</span>
    <span className={WF_PAUSE_DESC_CLASS}>主会话与子代理将在当前步骤完成后冻结，已阻止空闲休眠；点击底栏停止旁的「▶」按钮即可继续运行</span>
  </div>;
}

/** 底栏停止按钮旁的独立暂停/继续圆形按钮（运行中或已暂停时呈现）。 */
export function PauseToggleButton({ chat }: {
  /** 当前前台会话状态摘要（欢迎页为空）。 */
  chat?: Pick<Chat, 'running' | 'agentPause'> | null;
}) {
  const paused = Boolean(chat?.agentPause?.paused);
  const visible = Boolean(chat && (chat.running || paused));
  if (!visible) return null;
  const label = paused ? '继续运行' : '全局暂停';
  const hint = paused ? '继续运行（释放全局暂停）' : '全局暂停（完成当前步骤后冻结）';
  return <Tooltip text={hint}>
    <button type="button" id="pauseToggleBtn" className={CP_PAUSE_BTN_CLASS} data-paused={String(paused)}
      aria-label={label} aria-pressed={paused}
      onClick={() => void useWorkbench.getState().pauseToggle()}>
      {paused ? <Play size={13} fill="currentColor" aria-hidden="true" /> : <Pause size={13} fill="currentColor" aria-hidden="true" />}
    </button>
  </Tooltip>;
}
