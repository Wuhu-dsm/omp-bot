/** 海浪声和车铃分开控制；第一次用户操作时才启用音频设备。 */
class RideSound {
  context;
  waves;
  noise;

  /** 恢复因页面切换而暂停的声音。 */
  start() {
    this.context ??= new AudioContext();
    if (this.context.state === 'suspended') this.context.resume();
    return this.context;
  }

  /** 海浪的音量随涌浪周期起伏，关掉后不再处理噪声。 */
  toggleSea() {
    const ctx = this.start();
    const now = ctx.currentTime;
    if (this.waves) {
      const { source, tide, volume, swell } = this.waves;
      swell.gain.setTargetAtTime(0, now, 0.05);
      volume.gain.setTargetAtTime(0, now, 0.05);
      source.stop(now + 0.32);
      tide.stop(now + 0.32);
      this.waves = null;
      return false;
    }
    if (!this.noise) {
      this.noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const water = ctx.createBiquadFilter();
    water.type = 'lowpass';
    water.frequency.value = 1150;
    water.Q.value = -6;
    const volume = ctx.createGain();
    volume.gain.value = 0;
    volume.gain.setTargetAtTime(0.19, now, 0.45);
    source.connect(water).connect(volume).connect(ctx.destination);
    const tide = ctx.createOscillator();
    tide.frequency.value = 0.14;
    const swell = ctx.createGain();
    swell.gain.value = 0.12;
    tide.connect(swell).connect(volume.gain);
    tide.start();
    source.start();
    this.waves = { source, tide, volume, swell };
    return true;
  }

  /** 弹片的两次敲击各激发一组衰减速度不同的泛音。 */
  ring() {
    const ctx = this.start();
    for (const delay of [0, 0.135]) {
      const at = ctx.currentTime + delay;
      for (const [hz, level, decay] of [[1320, 0.15, 1.4], [2626, 0.06, 0.74], [3570, 0.035, 0.48]]) {
        const tone = ctx.createOscillator();
        const volume = ctx.createGain();
        tone.frequency.value = hz * (1 - delay / 8);
        volume.gain.setValueAtTime(0, at);
        volume.gain.linearRampToValueAtTime(level, at + 0.004);
        volume.gain.exponentialRampToValueAtTime(0.0001, at + decay);
        tone.connect(volume).connect(ctx.destination);
        tone.start(at);
        tone.stop(at + decay);
      }
    }
  }
}
