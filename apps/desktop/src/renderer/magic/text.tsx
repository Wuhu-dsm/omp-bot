/** 当前工作区的公开目录是所有原文装饰的唯一来源。 */
import { useMemo, type ComponentProps } from 'react';
import { useWorkbench } from '../store';
import { magicInk } from './ink';
import { PaintedTextarea } from './textarea';

/** 选区和焦点变化不会重新扫描同一份草稿。 */
function useMagicInk(text: string) {
  const catalog = useWorkbench(state => state.magicKeywords);
  return useMemo(() => magicInk(text, catalog), [text, catalog]);
}

/** 在消息中原位绘制命中的原词，不另建隐藏副本。 */
export function MagicText({ text }: { /** 可选择、复制和搜索的原文。 */ text: string }) {
  return useMagicInk(text) ?? text;
}

/** 为已有输入控件应用当前工作区的字形色谱。 */
export function MagicTextarea(props: Omit<ComponentProps<typeof PaintedTextarea>, 'ink'>) {
  return <PaintedTextarea {...props} ink={useMagicInk(props.value)} />;
}
