import type { ProviderApi, ProviderCatalog, ProviderDetail, ProviderScope } from '@omp-bot/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface ProviderNotice {
  /** 仅展示安全的结果说明。 */ text: string;
  /** 是否是需要处理的异常。 */ error?: boolean;
}

export interface ProviderDetailView {
  /** 最近一次读取的可展示目录。 */ detail?: ProviderDetail;
  /** 读取或联网刷新失败，旧模型仅作参考。 */ failed?: boolean;
}

/** 记录当前配置面的只读结果，离开工作区时不接收旧请求的回复。 */
export function useProviderDirectory(api: ProviderApi, scope: ProviderScope) {
  const [catalog, setCatalog] = useState<ProviderCatalog>();
  const [reading, setReading] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<ProviderNotice>();
  const [failedRefresh, setFailedRefresh] = useState<ReadonlySet<string>>();
  const active = useRef(false);
  const serial = useRef(0);
  const mutation = useRef(false);

  const accept = useCallback((value: ProviderCatalog) => {
    setCatalog(value);
    setReading(false);
    setReadFailed(false);
    setRevision(current => current + 1);
  }, []);

  const read = useCallback(async () => {
    if (!active.current) return;
    const ticket = ++serial.current;
    setReading(true);
    try {
      const result = await api.catalog(scope);
      if (active.current && ticket === serial.current) accept(result);
    } catch {
      if (active.current && ticket === serial.current) {
        setReading(false);
        setReadFailed(true);
      }
    }
  }, [accept, api, scope]);

  useEffect(() => {
    active.current = true;
    void read();
    return () => {
      active.current = false;
      serial.current++;
      void api.close(scope).catch(() => {});
    };
  }, [api, read, scope]);

  async function change<T>(call: () => Promise<T>, apply: (value: T) => void, failure: ProviderNotice) {
    if (mutation.current || !active.current) return false;
    mutation.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      const result = await call();
      if (!active.current) return false;
      apply(result);
      return true;
    } catch {
      if (active.current) setNotice(failure);
      return false;
    } finally {
      mutation.current = false;
      if (active.current) setBusy(false);
    }
  }

  function replace(value: ProviderCatalog) {
    serial.current++;
    accept(value);
  }

  function recordRefreshFailure(id: string, failed: boolean) {
    setFailedRefresh(previous => {
      if (failed) return previous?.has(id) ? previous : new Set(previous).add(id);
      if (!previous?.has(id)) return previous;
      const next = new Set(previous);
      next.delete(id);
      return next.size ? next : undefined;
    });
  }

  async function refresh(id?: string) {
    if (!catalog) {
      await read();
      return;
    }
    await change(async () => {
      try {
        return await api.refresh(scope, id);
      } catch (error) {
        if (active.current) {
          if (id) recordRefreshFailure(id, true);
          else setFailedRefresh(new Set([
            ...catalog.configured.map(item => item.id),
            ...catalog.brands.flatMap(brand => brand.entries.map(entry => entry.target)),
          ]));
        }
        throw error;
      }
    }, value => {
      replace(value);
      if (id) recordRefreshFailure(id, false);
      else setFailedRefresh(undefined);
    }, { error: true, text: '模型目录刷新失败。保留上次结果，可再次刷新。' });
  }

  async function logout(id: string, credentialId: number, remote: boolean) {
    const ok = await change(() => api.logout(scope, id, credentialId, remote), result => {
      const text = result.removed ? '已移除这个账号的本地凭据。' : '未移除本地凭据。';
      setNotice({ error: !result.removed || result.remoteFailed,
        text: text + (result.remoteFailed ? '远端注销失败。' : '') + (result.remaining ? '其他账号或认证来源仍有效。' : '') });
    }, { error: true, text: '退出失败。请刷新后重新核对账号。' });
    void read();
    return ok;
  }

  function trust(path: string, enabled: boolean) {
    return change(() => api.trust(scope, path, enabled), replace,
      { error: true, text: enabled ? '未能授权此插件。' : '未能撤销此插件的授权。' });
  }

  return { catalog, reading, readFailed, revision, busy, notice, failedRefresh, setNotice, read, refresh, logout, trust, recordRefreshFailure };
}

/** 按当前页面读取实际存储目标的全部模型；同一作用域中保留最近结果以便刷新失败时展示。 */
export function useProviderDetails(api: ProviderApi, scope: ProviderScope, targets: readonly string[], revision: number, paused: boolean) {
  const [views, setViews] = useState<ReadonlyMap<string, ProviderDetailView>>(() => new Map());
  useEffect(() => {
    if (paused || !targets.length) return;
    let current = true;
    for (const id of targets) {
      void api.detail(scope, id).then(detail => {
        if (!current) return;
        setViews(previous => {
          const old = previous.get(id)?.detail;
          return new Map(previous).set(id, { detail: detail.state === 'failed' && !detail.models.length && old?.models.length
            ? { ...detail, models: old.models } : detail });
        });
      }, () => {
        if (!current) return;
        setViews(previous => new Map(previous).set(id, { detail: previous.get(id)?.detail, failed: true }));
      });
    }
    return () => { current = false; };
  }, [api, scope, targets, revision, paused]);
  return views;
}
