/** 工具卡与本轮改动卡只请求定位，选择、放大与焦点恢复仍由当前工作区管理。 */
import { createContext, useContext } from 'react';

/** 按工具调用打开会话快照审阅；可选附带按本轮打开 ChangeJournal 改动视图的入口。 */
export type OpenReview = ((source: HTMLElement, toolId: string, path?: string) => void) & {
  /** 从单轮底部 Diff 卡直接定位到本轮改动视图及目标文件。 */
  openTurn?: (source: HTMLElement, turnId: string, path?: string) => void;
};

export const ReviewAccess = createContext<OpenReview | undefined>(undefined);

/** 嵌套时间线没有当前工作区的写入权限或审阅路由。 */
export function useOpenReview() {
  return useContext(ReviewAccess);
}
