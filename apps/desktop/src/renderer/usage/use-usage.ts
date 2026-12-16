/** 只在当前配置范围发布结果，后台轮询沿用 OMP 的刷新间隔。 */
import { useEffect, useRef, useState } from 'react';
import type { ProviderScope, ProviderUsage } from '@omp-bot/protocol';
import { useWorkbench } from '../store';

const empty: ProviderUsage[] = [];

/** 凭据变更立即清空旧报告；普通刷新失败则保留同一范围的旧数据。 */
export function useUsage(scope: ProviderScope) {
  const api = useWorkbench(s => s.client.providers);
  const [rows, setRows] = useState(empty);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const refresh = useRef<() => void>(undefined);

  useEffect(() => {
    let version = 0;
    let timer: number | undefined;
    let next = Infinity;
    let pending = false;
    function schedule() {
      clearTimeout(timer);
      if (!pending && next !== Infinity && useWorkbench.getState().foreground) {
        timer = window.setTimeout(() => void load(false), Math.max(0, next - Date.now()));
      }
    }
    async function load(manual: boolean) {
      const current = ++version;
      clearTimeout(timer);
      pending = true;
      setBusy(true);
      try {
        const snapshot = await api.usage(scope, manual);
        if (current !== version) return;
        if (!snapshot.status || snapshot.providers.length) setRows(snapshot.providers);
        setFailed(snapshot.status === 'failed');
        next = snapshot.intervalMs === null ? Infinity : Date.now() + snapshot.intervalMs;
      } catch {
        if (current !== version) return;
        setFailed(true);
        next = Infinity;
      } finally {
        if (current === version) {
          pending = false;
          setBusy(false);
          schedule();
        }
      }
    }
    refresh.current = () => { if (!pending) void load(true); };
    const off = api.onChange(() => {
      setRows(empty);
      setFailed(false);
      void load(false);
    });
    const unsubscribe = useWorkbench.subscribe((state, previous) => {
      if (state.foreground !== previous.foreground) schedule();
    });
    void load(false);
    return () => {
      ++version;
      clearTimeout(timer);
      off();
      unsubscribe();
      refresh.current = undefined;
    };
  }, [api, scope]);
  return { rows, busy, failed, refresh: () => refresh.current?.() };
}
