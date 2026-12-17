/** 原画坐标：车轴、曲柄与脚掌都是锚点，整车只在场景层做一次等比缩放。 */
const cyclist = (() => {
  const ink = '#111b35';
  const crankX = 764, crankY = 689;
  const gripX = 976, gripY = 394;
  let pigment;

  function stroke(g, x, y, endX, endY, width, color) {
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(endX, endY);
    g.lineWidth = width;
    g.strokeStyle = color;
    g.stroke();
  }

  function turn(g, image, x, y, angle) {
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    g.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
    g.restore();
  }

  // 两段腿长固定，膝盖选朝前的交点，避免脚蹬转过最高点时反折。
  function leg(g, foot, angle, near) {
    const x = crankX + 74 * Math.cos(angle), y = crankY + 74 * Math.sin(angle);
    const hipX = near ? 791 : 747, hipY = 460;
    const ankleX = x - 19, ankleY = y - 42;
    const dx = ankleX - hipX, dy = ankleY - hipY;
    const d = Math.hypot(dx, dy);
    const along = (133 ** 2 - 143 ** 2 + d * d) / (2 * d);
    const ahead = Math.sqrt(133 ** 2 - along * along);
    const kneeX = hipX + (along * dx + ahead * dy) / d;
    const kneeY = hipY + (along * dy - ahead * dx) / d;
    const orange = near ? pigment : '#e77a22';

    stroke(g, crankX, crankY, x, y, 21, ink);
    stroke(g, crankX, crankY, x, y, 14, '#a79387');
    stroke(g, crankX, crankY - 3, x, y - 3, 6, '#f5e1bd');
    if (near) {
      stroke(g, crankX - 1, crankY, crankX + 1, crankY, 10, ink);
      stroke(g, crankX - 1, crankY, crankX + 1, crankY, 5, '#ffbf52');
    }
    stroke(g, x - 22, y, x + 22, y, 19, ink);
    stroke(g, x - 22, y, x + 22, y, 12, '#9a8884');
    stroke(g, x - 19, y - 2, x + 4, y - 2, 6, '#f3deb6');
    stroke(g, hipX, hipY, kneeX, kneeY, 44, ink);
    stroke(g, kneeX, kneeY, ankleX, ankleY, 30, ink);
    stroke(g, hipX, hipY, kneeX, kneeY, 37, orange);
    stroke(g, kneeX, kneeY, ankleX, ankleY, 23, orange);
    stroke(g, kneeX + 8, kneeY - 8, kneeX + 10, kneeY + 1, 4, '#e67826');
    stroke(g, kneeX - 6, kneeY + 4, kneeX - 8, kneeY + 11, 1.7, '#ae4a21');
    g.drawImage(foot, x - 50, y - 52);
  }

  // 每片的末端与下一片起点共用偏移，围巾花纹随布面弯曲，领口保持不动。
  function flutter(g, scarf, time) {
    const width = scarf.naturalWidth, step = 13;
    const wave = x => (1 - x / width) * (21 * Math.sin(x / 82 + time * 5.2) + 8 * Math.cos(x / 50 + time * 6.4));
    let y = wave(0);
    for (let x = 0; x < width; x += step) {
      const next = wave(x + step);
      g.save();
      g.transform(1, (next - y) / step, 0, 1, x + 125, y + 125);
      g.drawImage(scarf, x, 0, step + 1, scarf.naturalHeight, 0, 0, step + 1, scarf.naturalHeight);
      g.restore();
      y = next;
    }
  }

  function pelican(g, art, time, phase) {
    g.save();
    g.translate(gripX, gripY);
    g.rotate(0.009 * Math.sin(phase * 2));
    g.translate(-gripX, -gripY);
    flutter(g, art.scarf, time);
    g.save();
    g.translate(863, 261);
    g.rotate(0.02 * Math.sin(phase + 0.32) + 0.012 * Math.sin(time * 1.6));
    g.translate(-863, -261);
    g.drawImage(art.head, 690, 25);
    const open = Math.min(1, Math.abs(time % 4.6 - 3.25) * 9);
    g.beginPath();
    g.ellipse(883.5, 109.5, 7.8, 1.4 + open * 7.4, 0, 0, Math.PI * 2);
    g.fillStyle = '#0b0d16';
    g.fill();
    if (open > 0.7) {
      g.beginPath();
      g.arc(886, 106, 2, 0, Math.PI * 2);
      g.fillStyle = '#fffbed';
      g.fill();
    }
    g.restore();
    g.drawImage(art.body, 430, 230);
    g.restore();
  }

  function bell(g, image, ring) {
    turn(g, image, 1099, 351, Math.sin(36 * ring) * 0.23 * (1 - ring));
    if (ring >= 1) return;
    g.save();
    g.translate(1102, 351);
    g.globalAlpha = 1 - ring * ring;
    g.rotate(-1.35);
    for (let i = 0; i < 3; i++) {
      const x = 30 + 13 * ring;
      stroke(g, x, 0, x + 17, 0, 7.6, ink);
      stroke(g, x, 0, x + 17, 0, 4, '#ffd657');
      g.rotate(0.46);
    }
    g.restore();
  }

  /** 远侧蹬踏在车架后方，近侧在链轮前方，二者永远相差半圈。 */
  return function drawCyclist(g, art, time, distance, ring) {
    const phase = time * 3.8 - 0.72;
    pigment ??= g.createPattern(art.pigment, 'repeat');
    g.lineCap = 'round';
    g.drawImage(art.shadow, 350, 792);
    turn(g, art.wheel, 542, 668, distance / 155);
    turn(g, art.wheel, 1132, 668, distance / 155);
    leg(g, art.foot, phase + Math.PI, false);
    g.drawImage(art.bicycle, 375, 325);
    turn(g, art.gear, crankX, crankY, phase);
    leg(g, art.foot, phase, true);
    bell(g, art.chime, ring);
    pelican(g, art, time, phase);
  };
})();
