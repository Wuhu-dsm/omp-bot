/** 按视口重构海岸画面。远景只在尺寸变化时拼接，逐帧只改变取景位置。 */
class CoastScene {
  constructor(canvas, dock) {
    this.canvas = canvas;
    this.dock = dock;
    this.g = canvas.getContext('2d', { alpha: false });
    this.art = Object.fromEntries(Array.from(document.querySelectorAll('#art img'), image => [image.id, image]));
    this.coast = document.createElement('canvas');
  }

  /** 保持车轮为正圆，先给操作区和轮胎留白，再确定海面与道路的位置。 */
  resize() {
    const w = this.width = this.canvas.clientWidth;
    const h = this.height = this.canvas.clientHeight;
    const ratio = Math.min(2, window.devicePixelRatio);
    this.canvas.width = Math.round(w * ratio);
    this.canvas.height = Math.round(h * ratio);
    this.g.setTransform(ratio, 0, 0, ratio, 0, 0);
    const narrow = this.narrow = Math.min(1, Math.max(0, (1.34 - w / h) / 0.84));
    this.floor = Math.min(h * (0.843 - 0.11 * narrow), this.dock.getBoundingClientRect().top - h * 0.035);
    this.scale = Math.min((this.floor - Math.max(h * 0.08, 86 * narrow)) / 790, w / (1070 - 80 * narrow));
    this.road = this.floor - 124 * this.scale;
    this.horizon = Math.min(h * 0.51, this.floor - 360 * this.scale);
    this.margin = w * (0.045 - narrow * 0.023);
    this.flowers = Math.min(h / 942, w / (1490 - 710 * narrow));
    this.paintCoast(ratio);
  }

  // 竖屏向上多取天空，横向收窄空白海域，保留两侧的云团和灯塔。
  paintCoast(ratio) {
    const w = this.width + this.margin * 2, h = this.road + 12;
    this.coast.width = Math.ceil(w * ratio);
    this.coast.height = Math.ceil(h * ratio);
    const g = this.coast.getContext('2d', { alpha: false });
    g.scale(ratio, ratio);
    g.imageSmoothingQuality = 'high';
    const edge = Math.min(w * 0.368, 448 * this.horizon / 457);
    const sky = Math.min(1017, Math.round(this.horizon * 448 / edge));
    const bottom = this.horizon * (1 + 30 / sky);
    const plate = this.art.coast;
    g.drawImage(plate, 0, 1047, 1672, 208, 0, bottom - 1, w, h - bottom + 1);
    g.drawImage(plate, 448, 1017 - sky, 776, sky + 30, edge - 1, 0, w - 2 * edge + 2, bottom);
    g.drawImage(plate, 0, 1017 - sky, 448, sky + 30, 0, 0, edge, bottom);
    g.drawImage(plate, 1224, 1017 - sky, 448, sky + 30, w - edge, 0, edge, bottom);
  }

  sky(time) {
    const { g, art, width: w, height: h, narrow, margin, horizon } = this;
    const pan = -margin * (1 + 0.9 * Math.sin(time * 0.052));
    g.drawImage(this.coast, pan, 0, w + 2 * margin, this.road + 12);
    const sun = Math.min(w * 0.158, h * 0.1);
    const sunX = w * (0.8 - narrow * 0.06) - sun / 2;
    const sunY = h * (0.14 + narrow * 0.062) - sun / 2;
    g.drawImage(art.sun, sunX, sunX + sun > w - 145 ? Math.max(85, sunY) : sunY, sun, sun);
    const unit = Math.min(w / 950, h / 941);
    const boatX = w * ((0.22 + time * 0.0037) % 1.2 - 0.1);
    g.drawImage(art.sailboat, boatX - 48 * unit, horizon + (Math.sin(time * 1.7) * 2 - 66) * unit, 96 * unit, 105 * unit);
    for (let i = 0; i < 3; i++) {
      const x = (i === 0 ? 0.32 : 0.71 + i * 0.062) - 0.012 * time;
      const y = (i === 0 ? 0.114 : i === 1 ? 0.263 : 0.191) + narrow * 0.09;
      const span = (i === 1 ? 76 : 103) * unit;
      const rise = Math.sin(time * 1.75 + i * 2);
      g.drawImage(art.gull, w * (x - 1.2 * Math.floor((x + 0.11) / 1.2)), h * y + rise * unit * 7,
        span, span * (0.42 + 0.085 * Math.cos(time * 3 + i)));
    }
    // 零落的高光在海面上轮流闪烁，而不是整层水面同时变亮。
    g.fillStyle = '#fffdec';
    for (let i = 0; i < 31; i++) {
      const light = Math.sin(time * 2.75 + i * 7.83);
      if (light < 0.45) continue;
      const x = w * ((i * 0.618 + 0.024) % 1) + pan * 0.35;
      const y = horizon + (this.road - horizon) * (0.17 + (i * 0.326) % 0.77);
      const size = (light - 0.45) * unit * 20;
      g.globalAlpha = light;
      g.beginPath();
      g.moveTo(x - size * 1.6, y);
      g.lineTo(x - 1, y - 1.3);
      g.lineTo(x, y - size);
      g.lineTo(x + 1, y - 1.3);
      g.lineTo(x + size * 1.6, y);
      g.lineTo(x + 1, y + 1.3);
      g.lineTo(x, y + size);
      g.lineTo(x - 1, y + 1.3);
      g.fill();
    }
    g.globalAlpha = 1;
  }

  /** 轮胎转角与路面位移共用同一段行程，切换速度不会重置相位。 */
  draw(time, ring) {
    const { g, art, width: w, height: h, scale, flowers, road } = this;
    this.sky(time);
    const distance = time * 615;
    const tile = Math.max(w * 0.28, scale * 720);
    for (let x = -((distance * scale) % tile); x < w; x += tile) {
      g.drawImage(art.road, x, road - 8, tile + 1, h - road + 8);
    }
    g.save();
    g.translate(w / 2, this.floor);
    g.scale(scale, scale);
    g.translate(-837, -823);
    cyclist(g, art, time, distance, ring);
    g.restore();

    g.save();
    g.translate(0, h);
    g.transform(flowers, 0, 0.017 * flowers * Math.sin(2.7 * time), flowers, 0, 0);
    g.drawImage(art.poppies, -6, -406);
    g.drawImage(art.daisies, w / flowers - 476, -406);
    g.restore();
  }
}
