import type { FocusEvent } from 'react';

const prevent = (event: { /** 阻止把密码导出到系统。 */ preventDefault(): void }) => event.preventDefault();

/** 密码只由原生输入控件暂存，不允许复制、剪切或拖出；去往同一表单的提交键仍可答复。 */
export const secretInput = {
  type: 'password', autoComplete: 'off', spellCheck: false, autoCapitalize: 'none', autoCorrect: 'off',
  onCopy: prevent, onCut: prevent, onDragStart: prevent,
  onBlur(event: FocusEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    if (!input.form?.contains(event.relatedTarget)) input.value = '';
  },
} as const;
