/** 工作区切换、失焦或修改前缀立即撤销当前结果发布，不需要取消宿主磁盘任务。 */
export function requestFileMatches(search: () => Promise<string[]>, publish: (paths?: readonly string[]) => void): () => void {
  let stale = false;
  void search().then(
    paths => { if (!stale) publish(paths); },
    () => { if (!stale) publish(); },
  );
  return () => { stale = true; };
}
