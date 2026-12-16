import { useCallback, useLayoutEffect, useState } from 'react';

/** 可见读取得到的当前观测，附带发起请求时的真实状态修订。 */
export interface VisibleSnapshot<T> {
  /** 结果只可在关联的 Tab、纪元与目标中使用。 */ key: string;
  /** 发起本次查询时所对应的会话状态快照。 */ revision?: unknown;
  /** 最新成功快照，失败时可用于带提示的只读回看。 */ data?: T;
  /** 最近读取未能到达目标。 */ error?: true;
}

/** 可见时才读取，单次往返完成后再调度下一次；隐藏与旧轮次的响应不会更新视图。 */
export function useVisibleQuery<T>(
  key: string | undefined,
  enabled: boolean,
  request: () => Promise<T>,
  interval: (data?: T, last?: T) => number,
  revision?: unknown,
  merge?: (previous: T | undefined, next: T) => T,
  stopAfter?: (data: T) => boolean,
) {
  const [query, setQuery] = useState<VisibleSnapshot<T>>();
  const [requestNumber, setRequestNumber] = useState(0);
  const refresh = useCallback(() => setRequestNumber(n => n + 1), []);
  const current = key && query?.key === key ? query : undefined;
  const previousData = current?.data;
  const ended = previousData !== undefined && stopAfter?.(previousData) === true;

  // 在隐藏或切换目标提交到页面时同步撤销旧定时器。
  useLayoutEffect(() => {
    if (!key || !enabled || ended) return;
    const requestKey = key;
    let last = previousData;
    let disposed = false;
    let timer: number | undefined;
    async function update() {
      let next: T | undefined;
      try {
        next = await request();
        if (disposed) return;
        const data = next;
        last = data;
        setQuery(previous => ({ key: requestKey, revision,
          data: merge ? merge(previous?.key === requestKey ? previous.data : undefined, data) : data }));
      } catch {
        if (disposed) return;
        setQuery(previous => ({ key: requestKey, revision, data: previous?.key === requestKey ? previous.data : undefined, error: true }));
      }
      const delay = interval(next, last);
      if (delay > 0) timer = window.setTimeout(() => { void update(); }, delay);
    }
    void update();
    return () => { disposed = true; window.clearTimeout(timer); };
    // 成功响应由这个循环接收，无需在快照更新时重复创建循环。
  }, [key, enabled, ended, request, interval, revision, merge, requestNumber]);

  return { current, refresh };
}
