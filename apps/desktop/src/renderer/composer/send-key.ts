import type { KeyboardEvent } from 'react';
import type { Preferences } from '../model';

/** 两处消息输入器遵循同一发送组合键；换行和输入法确认保留原生行为。 */
export function isSendKey(event: KeyboardEvent<HTMLTextAreaElement>, key: Preferences['sendKey']): boolean {
  return !event.defaultPrevented && !event.nativeEvent.isComposing && event.keyCode !== 229 &&
    event.key === 'Enter' && !event.shiftKey && !event.altKey && (key === 'ctrl_enter') === (event.ctrlKey || event.metaKey);
}
