import { moonEjectGlsl, moonSurfaceGlsl } from "./moon-shaders.js";

/** 全屏三角形无需单独上传顶点；片元以实际像素为坐标。 */
export const prismCloudVertex = `#version 300 es
void main() {
  vec2 vertex = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(vertex * 2.0 - 1.0, 0.0, 1.0);
}`;

/** 2×2 离散点彩、三段密度衰减、锐利青边和沿弧扫掠的流光。 */
export const prismCloudFragment = `#version 300 es
precision highp float;
precision highp int;
out vec4 fragColor;

uniform vec4 uViewport; // 物理像素宽、高、DPR、强度
uniform vec4 uArc; // 弧心、半径、场景缩放
uniform float uTime;

uint hashU(uint x) {
  x = ((x >> 16u) ^ x) * 0x7feb352du;
  x = ((x >> 15u) ^ x) * 0x846ca68bu;
  return (x >> 16u) ^ x;
}
float hashF(uvec2 p, uint salt) {
  return float(hashU(p.x * 1664525u ^ p.y * 1013904223u ^ salt)) / 4294967296.0;
}
float bell(float x) { return exp(-x * x); }

${moonSurfaceGlsl}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uViewport.y - gl_FragCoord.y);
  if (uMoon) {
    fragColor = vec4(lunar(px) * uViewport.w, uViewport.w);
    return;
  }
  uvec2 cell = uvec2(floor(px * 0.5));
  vec2 cPos = vec2(cell) * 2.0 + 1.0;
  vec2 rel = cPos - uArc.xy;
  float scale = uArc.w;
  float theta = atan(rel.y, rel.x);
  float wave = (sin(theta * 32.0 - uTime * 0.95) * 3.8 + cos(theta * 64.0 + uTime * 0.55) * 1.6) * scale;
  float dist = uArc.z - length(rel) + wave;
  float sweepAngle = -2.42 + mod(uTime * 0.14, 1.35);
  float sweep = bell((theta - sweepAngle) / 0.16);

  vec3 colCyan   = vec3(0.06, 0.88, 0.96);
  vec3 colPink   = vec3(0.98, 0.28, 0.78);
  vec3 colViolet = vec3(0.58, 0.38, 0.96);
  vec3 colPlum   = vec3(0.46, 0.08, 0.34);
  float vig = clamp(1.0 - pow(length(cPos - uViewport.xy * 0.52) / (1520.0 * scale), 3.0), 0.24, 1.0);
  vec3 outCol = vec3(0.0);
  float outAlpha = 0.0;

  if (dist >= 0.0) {
    float pCyan = exp(-dist / (16.0 * scale));
    float pPink = exp(-dist / (135.0 * scale)) * min(1.0, dist / (9.0 * scale)) * 0.90;
    float pPlum = exp(-dist / (620.0 * scale)) * min(1.0, dist / (26.0 * scale)) * 0.76;
    float pTotal = min(1.0, pCyan + pPink + pPlum);
    float h = hashF(cell, 539363090u);
    float flicker = 0.86 + 0.14 * sin(uTime * 2.2 + h * 40.0);

    if (dist < 4.5 * scale) {
      float rimBoost = 1.0 + 0.24 * sin(theta * 46.0 - uTime * 1.4) + sweep * 0.65;
      outCol = mix(colCyan, vec3(1.0), 0.35 + sweep * 0.45) * rimBoost;
      outAlpha = 0.96 * vig;
    } else if (pTotal > 0.004 && h < pTotal) {
      if (h < pCyan) {
        outCol = mix(colCyan, colViolet, 0.26 + sweep * 0.35);
        outAlpha = 0.92 * flicker * vig;
      } else if (h < pCyan + pPink) {
        outCol = mix(colPink, colViolet, hashF(cell, 982451653u) * 0.45);
        outCol += vec3(0.18, 0.12, 0.24) * sweep;
        outAlpha = 0.88 * flicker * vig;
      } else {
        outCol = colPlum;
        outAlpha = 0.78 * vig;
      }
    }

    float aura = exp(-dist / (165.0 * scale)) * 0.22;
    vec3 auraCol = mix(colPink, colCyan, exp(-dist / (42.0 * scale))) + vec3(0.22) * sweep * exp(-dist / (50.0 * scale));
    outCol = mix(auraCol, outCol, clamp(outAlpha, 0.0, 1.0));
    outAlpha = max(outAlpha, aura);
  } else {
    outCol = mix(colCyan, colViolet, 0.35) + vec3(0.25) * sweep;
    outAlpha = exp(dist / (48.0 * scale)) * 0.20;
  }

  // 512 像素周期的微晶暗纹只出现于深色背景。
  uvec2 grainCell = uvec2(uint(px.x) & 511u, uint(px.y) & 511u);
  float grain = hashF(grainCell, 3266489909u);
  if (grain < 0.024) {
    float gAlpha = 0.075 * (0.65 + 0.35 * sin(uTime + grain * 120.0));
    outCol = mix(outCol, grain < 0.012 ? colCyan : vec3(1.0), 0.5);
    outAlpha = max(outAlpha, gAlpha);
  }

  float finalAlpha = clamp(outAlpha * uViewport.w, 0.0, 1.0);
  fragColor = vec4(outCol * finalAlpha, finalAlpha);
}`;

/** 立方根密度使多数星尘贴近弧脊，少量粒子散向整个工作区。 */
export const prismDustVertex = `#version 300 es
in vec4 aSeed;
out float vAlpha;
out float vHue;
uniform vec4 uViewport;
uniform vec4 uArc;
uniform float uTime;
uniform float uMaxReach;

${moonEjectGlsl}

void main() {
  if (uCorona) {
    eject(uArc.xy, uArc.z);
    return;
  }
  float driftAngle = (aSeed.w - 0.5) * 0.025 * sin(uTime * 0.35 + aSeed.x * 18.0);
  float theta = mix(-2.85, -1.62, aSeed.x) + driftAngle;
  float radialBase = max((1.0 - pow(max(0.0001, aSeed.y), 0.3333)) * uMaxReach, 10.0 * uArc.w);
  float outwardDrift = mod(aSeed.w + uTime * (0.012 + aSeed.z * 0.018), 1.0);
  float hOut = radialBase * (0.35 + 0.65 * outwardDrift);
  if (aSeed.z > 0.90) hOut = uMaxReach * (0.3 + aSeed.y * 1.45);
  vec2 pos = uArc.xy + vec2(cos(theta), sin(theta)) * (uArc.z + hOut);
  gl_Position = vec4(pos.x / uViewport.x * 2.0 - 1.0, 1.0 - pos.y / uViewport.y * 2.0, 0.0, 1.0);

  float twinkle = 0.58 + 0.42 * sin(uTime * (1.4 + aSeed.z * 2.4) + aSeed.w * 42.0);
  float distFade = clamp(1.0 - hOut / (uMaxReach * 1.18), 0.10, 1.0);
  float sweepOffset = (theta - (-2.42 + mod(uTime * 0.14, 1.35))) / 0.18;
  float sweep = exp(-sweepOffset * sweepOffset);
  vAlpha = distFade * twinkle * (0.42 + aSeed.z * 0.58 + sweep * 0.45) * uViewport.w * 0.96;
  vHue = clamp(aSeed.z * 0.75 + sweep * 0.4, 0.0, 1.0);
  gl_PointSize = (1.05 + aSeed.z * 1.45 + sweep * 0.9) * uViewport.z;
}`;

/** 点状星尘以预乘透明度叠加到点彩云层。 */
export const prismDustFragment = `#version 300 es
precision highp float;
in float vAlpha;
in float vHue;
out vec4 fragColor;

void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float shape = 1.0 - smoothstep(0.08, 0.5, d);
  vec3 white = vec3(0.98, 0.98, 1.0);
  vec3 cyan = vec3(0.22, 0.90, 0.98);
  vec3 pink = vec3(0.98, 0.35, 0.82);
  vec3 col = vHue < 0.55 ? mix(white, cyan, vHue / 0.55) : mix(cyan, pink, (vHue - 0.55) / 0.45);
  float a = clamp(vAlpha * shape, 0.0, 1.0);
  fragColor = vec4(col * a, a);
}`;
