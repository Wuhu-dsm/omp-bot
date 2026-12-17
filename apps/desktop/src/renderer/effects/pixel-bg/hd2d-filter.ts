/** PixiJS v8 HD-2D 像素后处理滤镜：提供选择性光学泛光、海面微光、大气雾感与掌机 LCD 点阵质感。 */
import { defaultFilterVert, Filter, GlProgram, UniformGroup } from 'pixi.js';
import type { BackgroundTheme } from '../../../shared/desktop';

const SCENE_INDEX: Record<BackgroundTheme, number> = {
  vice: 0,
  kingdom: 1,
  hyrule: 2,
  gameboy: 3,
};

const HD2D_FRAGMENT = /* glsl */ `
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform float uTime;
uniform float uTheme;
uniform float uScene;
uniform float uAmbient;
uniform vec2 uPointer;
uniform vec2 uTexel;

vec3 brightPass(vec3 c, float threshold) {
  float m = max(max(c.r, c.g), c.b);
  float soft = smoothstep(threshold, threshold + 0.34, m);
  return c * soft;
}

void main() {
  vec2 uv = vTextureCoord;
  vec2 sampleUv = uv;

  // GTA 6 罪恶海滨：在海湾水体区间叠加极细微的像素量化水平波纹微光
  if (uScene < 0.5 && uv.y > 0.60 && uv.y < 0.84) {
    float waveBand = floor(uv.y * 150.0);
    float ripple = sin(waveBand * 1.7 + uTime * 2.4 + uv.x * 16.0) * 0.0012;
    sampleUv.x += ripple * (1.0 - uAmbient * 0.35);
  }

  vec4 base = texture(uTexture, sampleUv);
  vec3 col = base.rgb;

  // 轻量 6 点选择性光学泛光（让霓虹灯牌、金币、希卡符文、篝火与激光自然发光）
  float spread = mix(2.4, 1.7, uTheme);
  float thresh = mix(0.54, 0.80, uTheme);
  vec2 stepUv = uTexel * spread;
  vec3 b0 = brightPass(texture(uTexture, sampleUv + vec2(stepUv.x, 0.0)).rgb, thresh);
  vec3 b1 = brightPass(texture(uTexture, sampleUv - vec2(stepUv.x, 0.0)).rgb, thresh);
  vec3 b2 = brightPass(texture(uTexture, sampleUv + vec2(0.0, stepUv.y)).rgb, thresh);
  vec3 b3 = brightPass(texture(uTexture, sampleUv - vec2(0.0, stepUv.y)).rgb, thresh);
  vec3 b4 = brightPass(texture(uTexture, sampleUv + stepUv * 1.5).rgb, thresh + 0.04);
  vec3 b5 = brightPass(texture(uTexture, sampleUv - stepUv * 1.5).rgb, thresh + 0.04);
  vec3 bloom = (b0 + b1 + b2 + b3) * 0.20 + (b4 + b5) * 0.10;

  float bloomStrength = mix(0.58, 0.18, uTheme) * mix(1.0, 0.72, uAmbient);
  if (uScene < 0.5) {
    // 罪恶海滨：暗色增强霓虹粉青微色散光晕，浅色保持通透海风高光
    float ca = mix(0.0014, 0.0003, uTheme);
    float rGlow = brightPass(texture(uTexture, sampleUv + vec2(ca, 0.0)).rgb, 0.62).r;
    float bGlow = brightPass(texture(uTexture, sampleUv - vec2(ca, 0.0)).rgb, 0.62).b;
    col += bloom * bloomStrength * 1.18;
    col += vec3(rGlow * 0.12, 0.0, bGlow * 0.14) * (1.0 - uTheme);
  } else if (uScene < 1.5) {
    // 星耀蘑菇王国：干净柔和的星辉/金币高亮泛光
    col += bloom * bloomStrength * 0.90;
  } else if (uScene < 2.5) {
    // 海拉鲁静夜：晨雾/夜雾大气透视 + 篝火与神庙符文柔和光晕
    col += bloom * bloomStrength * 1.05;
    float mist = smoothstep(0.18, 0.72, uv.y) * (1.0 - smoothstep(0.72, 0.96, uv.y));
    vec3 mistTint = mix(vec3(0.04, 0.14, 0.18), vec3(0.88, 0.96, 0.94), uTheme);
    col = mix(col, mistTint, mist * mix(0.10, 0.12, uTheme));
  } else {
    // 掌机星海：经典四阶 LCD 子像素点阵网格 + 柔和玻璃面板反光
    col += bloom * bloomStrength * mix(1.12, 0.22, uTheme);
    vec2 cell = fract(gl_FragCoord.xy / 3.0);
    float grid = smoothstep(0.0, 0.18, cell.x) * smoothstep(0.0, 0.18, cell.y);
    float gridStrength = mix(0.11, 0.08, uTheme);
    col *= mix(1.0 - gridStrength, 1.0, grid);
    float sheen = smoothstep(0.95, 0.15, abs(uv.x * 0.8 + uv.y * 0.55 - 0.52));
    col += mix(vec3(0.02, 0.06, 0.03), vec3(0.04, 0.05, 0.02), uTheme) * sheen * 0.35;
  }

  // 指针微弱光学追光
  vec2 delta = uv - uPointer;
  delta.x *= 1.6;
  float cursorGlow = exp(-dot(delta, delta) * 14.0);
  vec3 cursorTint = uScene < 0.5
    ? vec3(0.95, 0.32, 0.68)
    : (uScene < 1.5 ? vec3(0.98, 0.82, 0.30) : (uScene < 2.5 ? vec3(0.22, 0.88, 0.98) : vec3(0.32, 0.92, 0.50)));
  col += cursorTint * cursorGlow * mix(0.055, 0.015, uTheme) * (1.0 - uAmbient * 0.6);

  // 暗色边缘极轻柔的电影级暗角，突出中景层次而不压暗文字
  float edge = length((uv - vec2(0.5)) * vec2(1.15, 1.05));
  float vig = smoothstep(0.55, 1.12, edge) * mix(0.22, 0.02, uTheme);
  col *= 1.0 - vig;

  finalColor = vec4(clamp(col, 0.0, 1.0), base.a);
}
`;

/** 面向 4 套深浅像素主题定制的 PixiJS v8 HD-2D 光学后处理滤镜。 */
export class Hd2dPixelFilter extends Filter {
  private readonly uniforms: UniformGroup;

  constructor() {
    const uniforms = new UniformGroup({
      uTime: { value: 0, type: 'f32' },
      uTheme: { value: 0, type: 'f32' },
      uScene: { value: 0, type: 'f32' },
      uAmbient: { value: 0, type: 'f32' },
      uPointer: { value: new Float32Array([0.65, 0.42]), type: 'vec2<f32>' },
      uTexel: { value: new Float32Array([1 / 1280, 1 / 800]), type: 'vec2<f32>' },
    });
    super({
      glProgram: GlProgram.from({
        vertex: defaultFilterVert,
        fragment: HD2D_FRAGMENT,
        name: 'omp-hd2d-pixel-filter',
      }),
      resources: {
        hd2dUniforms: uniforms,
      },
    });
    this.uniforms = uniforms;
  }

  /** 同步每帧时间、主题、场景类型、页面形态、指针归一化坐标与视口步长。 */
  sync(
    time: number,
    theme: 'dark' | 'light',
    scene: BackgroundTheme,
    ambient: boolean,
    px: number,
    py: number,
    width: number,
    height: number,
  ): void {
    const u = this.uniforms.uniforms;
    u.uTime = time;
    u.uTheme = theme === 'light' ? 1 : 0;
    u.uScene = SCENE_INDEX[scene];
    u.uAmbient = ambient ? 1 : 0;
    const ptr = u.uPointer as Float32Array;
    ptr[0] = px;
    ptr[1] = py;
    const texel = u.uTexel as Float32Array;
    texel[0] = 1 / Math.max(1, width);
    texel[1] = 1 / Math.max(1, height);
  }
}
