import type {
  DesktopBridge,
  DesktopHistory,
  DesktopList,
  DesktopSession,
  ProjectedMessage,
} from "@omp-bot/contracts";
import type { QueryClient } from "@tanstack/react-query";

/** 进程容量、项目与会话索引的公共查询键。 */
export const desktopListKey = ["desktop", "list"] as const;

/** 已获准目录的只读项目信息。 */
export function projectOptions(bridge: DesktopBridge, cwd: string) {
  return {
    queryKey: ["desktop", "project", cwd],
    queryFn: () => bridge.request({ type: "project", cwd }),
  };
}

/** 以快照周期划分历史查询，切换和重连时不复用失效的页面。 */
export function historyOptions(bridge: DesktopBridge, id: string, epoch: number) {
  return {
    queryKey: ["desktop", "history", id, epoch],
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      bridge.request(
        pageParam === null
          ? { type: "history", sessionId: id }
          : { type: "history", sessionId: id, after: pageParam },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (
      page: DesktopHistory,
      _pages: DesktopHistory[],
      _param: string | null,
      params: (string | null)[],
    ) => (page.next !== null && !params.includes(page.next) ? page.next : undefined),
    staleTime: Number.POSITIVE_INFINITY,
  };
}

/** 只有相邻页的边界消息能延续相同 ID；逐片拼接，不修改查询缓存。 */
export function historyMessages(pages: readonly DesktopHistory[]): ProjectedMessage[] {
  const result: ProjectedMessage[] = [];
  for (const page of pages) {
    for (const message of page.messages) {
      const last = result.at(-1);
      if (last && last.messageId === message.messageId && last.role === message.role) {
        result[result.length - 1] = { ...last, text: (last.text ?? "") + (message.text ?? "") };
      } else result.push(message);
    }
  }
  return result;
}

/** 无需等待索引往返，新登记的会话立即可以定位。 */
export function addListedSession(client: QueryClient, session: DesktopSession): void {
  client.setQueryData<DesktopList>(desktopListKey, (data) =>
    data && !data.sessions.some((item) => item.sessionId === session.sessionId)
      ? { ...data, sessions: [session, ...data.sessions] }
      : data,
  );
}
