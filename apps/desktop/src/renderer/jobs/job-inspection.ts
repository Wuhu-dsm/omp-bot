import type { SessionJobInspectionResult } from '@omp-bot/protocol';

/** 只根据原生详情核实过期；终态不依赖列表变化，仍由当前可见性控制。 */
export const jobInspection = {
  /** 已结算详情低频核实；一次传输失败不把已知终态恢复为活跃读频。 */
  interval(next?: SessionJobInspectionResult, last?: SessionJobInspectionResult) {
    const evidence = next ?? last;
    if (evidence && evidence.status !== 'ok') return 0;
    return !evidence || evidence.item?.status === 'running' ? 650 : 2400;
  },
  /** 同一强引用的原生过期为终点，改变窗口可见性也不应重查。 */
  stopAfter(next: SessionJobInspectionResult) {
    return next.status === 'expired';
  },
  /** 只在确证过期时保留最后一次已授权读取的输出与终态。 */
  merge(previous: SessionJobInspectionResult | undefined, next: SessionJobInspectionResult) {
    if (next.status !== 'expired' || previous?.status !== 'ok' && previous?.status !== 'expired') return next;
    return { ...next, item: previous.item?.status !== 'running' ? previous.item : undefined,
      commandSummary: previous.commandSummary, cwd: previous.cwd, exitCode: previous.exitCode,
      outputTail: previous.outputTail, outputTruncated: previous.outputTruncated, outputFirstLine: previous.outputFirstLine };
  },
};
