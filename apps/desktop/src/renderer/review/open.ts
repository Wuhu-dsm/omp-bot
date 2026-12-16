/** 工具卡只请求定位，选择、放大与焦点恢复仍由当前工作区管理。 */
import { createContext, useContext } from 'react';

export type OpenReview = (source: HTMLElement, toolId: string, path?: string) => void;
export const ReviewAccess = createContext<OpenReview | undefined>(undefined);

/** 嵌套时间线没有当前工作区的写入权限或审阅路由。 */
export function useOpenReview() {
  return useContext(ReviewAccess);
}
