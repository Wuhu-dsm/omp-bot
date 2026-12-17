import { TOOL_TARGET_CLASS } from './tool.styles';

/** 保留文件名末段（含扩展名或目录斜杠）；前半段可在窄窗产生中间省略号。 */
export function ToolTarget({ name }: { /** 当前显示的安全短目标。 */ name: string }) {
  const tail = name.length > 8 ? /.{1,8}$/su.exec(name)?.[0] : '';
  return <span className={TOOL_TARGET_CLASS} dir="ltr">
    <span>{tail ? name.slice(0, -tail.length) : name}</span>{tail && <span>{tail}</span>}
  </span>;
}