/** 无额外定时器：只对已呈现的帧采样，按需读取百分位。 */
export interface StageMetrics {
  /** 当前场景的出帧数。 */ frames: number;
  /** 相邻呈现间隔第九十五百分位，毫秒。 */ intervalP95: number;
  /** 场景逻辑和绘制提交耗时第九十五百分位，毫秒。 */ updateP95: number;
  /** 当前解码纹理估算字节数。 */ bytes: number;
  /** 当前窗口新旧景切换时的纹理峰值。 */ peakBytes: number;
  /** 实际渲染分辨率。 */ dpr: number;
}

function percentile(samples: Float32Array, total: number, since: number) {
  const from = Math.max(total - samples.length, since);
  if (from >= total) return 0;
  const sorted = new Float32Array(total - from);
  let n = 0;
  for (let i = from; i < total; i++) {
    const value = samples[i % samples.length];
    if (value >= 0) sorted[n++] = value;
  }
  return sorted.subarray(0, n).sort()[Math.ceil(n * .95) - 1] ?? 0;
}

/** 固定大小采样窗口，避免长会话无限累积。 */
export class FrameStats {
  private intervals = new Float32Array(120);
  private costs = new Float32Array(120);
  private frames = 0;
  private bytes = 0;
  private peakBytes = 0;

  /** 旧纹理在新景就绪时才释放；帧耗时独立于前一场景。 */
  reset(bytes: number) {
    this.peakBytes = Math.max(this.peakBytes, this.bytes + bytes);
    this.bytes = bytes;
    this.frames = 0;
  }

  /** 忽略从后台唤醒的首帧间隔。 */
  sample(interval: number, cost: number) {
    const index = this.frames++ % this.intervals.length;
    this.intervals[index] = interval > 0 ? interval : -1;
    this.costs[index] = cost;
  }

  /** 返回与下一次帧采样无共享引用的快照。 */
  read(dpr: number, since = 0): StageMetrics {
    return { frames: this.frames, dpr, bytes: this.bytes, peakBytes: this.peakBytes,
      intervalP95: percentile(this.intervals, this.frames, since), updateP95: percentile(this.costs, this.frames, since) };
  }
}
