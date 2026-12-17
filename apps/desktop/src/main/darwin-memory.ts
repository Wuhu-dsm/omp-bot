/** 只解析 top 的 PID、MEM 两列；汇总行和缺失项不参与统计。 */
export function parseDarwinMemory(output: string): Map<number, number> {
  const samples = new Map<number, number>();
  for (const line of output.split('\n')) {
    const match = /^\s*([1-9]\d*)\s+(\d+(?:\.\d+)?)([BKMGT])[+-]?\s*$/.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    const bytes = Number(match[2]) * 1024 ** 'BKMGT'.indexOf(match[3]);
    if (Number.isSafeInteger(pid) && Number.isFinite(bytes)) samples.set(pid, Math.round(bytes));
  }
  return samples;
}
