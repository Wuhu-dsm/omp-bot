import { useEffect, useEffectEvent, useMemo } from "react";

/** 从已展示的内容开始计时；表单用输入修订重新开始，后台卸载时清除。 */
export function useDialogTimeout(
  enabled: boolean,
  timeoutMs: number | undefined,
  revision: number,
  expire: () => void,
): void {
  const onExpire = useEffectEvent(expire);
  const schedule = useMemo(() => ({ timeoutMs, revision }), [timeoutMs, revision]);
  useEffect(() => {
    const wait = schedule.timeoutMs;
    if (!enabled || wait === undefined) return;
    const deadline = performance.now() + wait;
    let timer: number;
    const wake = () => {
      const remaining = deadline - performance.now();
      if (remaining <= 0) onExpire();
      else timer = window.setTimeout(wake, Math.min(Math.ceil(remaining), 2_147_483_647));
    };
    timer = window.setTimeout(wake, Math.min(wait, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [enabled, schedule]);
}
