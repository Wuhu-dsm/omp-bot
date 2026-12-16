import type { KeyboardEvent } from 'react';
import type { Preferences } from '../model';

/** 两处消息输入器遵循同一发送组合键；换行和输入法确认保留原生行为。 */
export function isSendKey(event: KeyboardEvent<HTMLTextAreaElement>, key: Preferences['sendKey']): boolean {
  return !event.defaultPrevented && !event.nativeEvent.isComposing && event.keyCode !== 229 &&
    event.key === 'Enter' && !event.shiftKey && !event.altKey && (key === 'ctrl_enter') === (event.ctrlKey || event.metaKey);
}

/** 将输入组合键转换成当前输入器的动作；Escape 不越过定向目标。 */
export function composerKeystroke(event: KeyboardEvent<HTMLTextAreaElement>, key: Preferences['sendKey'],
  action: string, allowed: boolean, localEscape: boolean): 'prevent' | 'submit' | 'stop' | undefined {
  if (isSendKey(event, key)) return allowed && !event.repeat && action !== 'stop' ? 'submit' : 'prevent';
  if (localEscape && action === 'stop' && allowed && event.key === 'Escape' &&
      !event.defaultPrevented && !event.nativeEvent.isComposing && event.keyCode !== 229) return event.repeat ? 'prevent' : 'stop';
}
