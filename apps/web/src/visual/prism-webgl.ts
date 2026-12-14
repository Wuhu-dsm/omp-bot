import { seededRandom } from "./canvas-loop.js";
import { attachMoonResources } from "./moon-scene.js";
import type { PrismRenderer } from "./prism-scene.js";
import {
  prismCloudFragment,
  prismCloudVertex,
  prismDustFragment,
  prismDustVertex,
} from "./prism-shaders.js";

const particleCount = 28_000;

function compile(gl: WebGL2RenderingContext, kind: number, source: string) {
  const shader = gl.createShader(kind);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
}

function link(gl: WebGL2RenderingContext, vertexSource: string, fragmentSource: string) {
  const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource);
  if (!vertex) return null;
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  if (!fragment) {
    gl.deleteShader(vertex);
    return null;
  }
  const program = gl.createProgram();
  if (program) {
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.detachShader(program, vertex);
    gl.detachShader(program, fragment);
  }
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!program || gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  gl.deleteProgram(program);
  return null;
}

function attachDust(gl: WebGL2RenderingContext, dust: WebGLProgram, buffer: WebGLBuffer) {
  const seeds = new Float32Array(particleCount * 4);
  const random = seededRandom(196020261);
  for (let i = 0; i < seeds.length; i++) seeds[i] = random();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
  const attribute = gl.getAttribLocation(dust, "aSeed");
  gl.enableVertexAttribArray(attribute);
  gl.vertexAttribPointer(attribute, 4, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
}

function selectPass(gl: WebGL2RenderingContext, program: WebGLProgram) {
  const viewport = gl.getUniformLocation(program, "uViewport");
  const arc = gl.getUniformLocation(program, "uArc");
  const time = gl.getUniformLocation(program, "uTime");
  return (x: number, y: number, radius: number, scale: number, seconds: number) => {
    gl.useProgram(program);
    gl.uniform4f(arc, x, y, radius, scale);
    gl.uniform1f(time, seconds);
    return viewport;
  };
}

/** 初始化两路预乘透明度渲染；任何分配或编译失败都释放已取得的资源。 */
export function createWebglPrism(
  canvas: HTMLCanvasElement,
  onMoonReady: () => void = () => {},
): PrismRenderer | undefined {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: false,
    premultipliedAlpha: true,
  });
  if (!gl) return;
  const cloud = link(gl, prismCloudVertex, prismCloudFragment);
  const dust = cloud && link(gl, prismDustVertex, prismDustFragment);
  const buffer = dust && gl.createBuffer();
  let moonResources: ReturnType<typeof attachMoonResources> | undefined;
  const unbindProgram = gl.useProgram.bind(gl, null);
  const dispose = () => {
    moonResources?.dispose();
    unbindProgram();
    if (buffer) gl.deleteBuffer(buffer);
    if (dust) gl.deleteProgram(dust);
    if (cloud) gl.deleteProgram(cloud);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  if (!cloud || !dust || !buffer) {
    dispose();
    return;
  }
  attachDust(gl, dust, buffer);
  moonResources = attachMoonResources(gl, cloud, dust, onMoonReady);
  if (gl.getError() !== gl.NO_ERROR) {
    dispose();
    return;
  }
  const selectCloud = selectPass(gl, cloud);
  const selectDust = selectPass(gl, dust);
  const reach = gl.getUniformLocation(dust, "uMaxReach");

  gl.clearColor(0, 0, 0, 0);
  gl.enable(gl.BLEND);
  return {
    animated: true,
    draw(width, height, arc, time, dpr, welcome, moon) {
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      }
      gl.clear(gl.COLOR_BUFFER_BIT);

      const useMoon = Boolean(moon?.ready);
      const clock = moon ? moon.time : time;
      const intensity = welcome ? 1 : 0.86;
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const cloudViewport = selectCloud(arc.x, arc.y, arc.radius, arc.scale, clock);
      gl.uniform4f(cloudViewport, width, height, dpr, intensity);
      if (moon) moonResources.feedCloud(useMoon, moon);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.blendFunc(gl.ONE, gl.ONE);
      const dustViewport = selectDust(arc.x, arc.y, arc.radius, arc.scale, clock);
      gl.uniform4f(dustViewport, width, height, dpr, intensity);
      gl.uniform1f(reach, (welcome ? 920 : 1080) * arc.scale);
      if (moon) moonResources.feedCorona(false, moon);
      gl.drawArrays(gl.POINTS, 0, particleCount);

      if (moon && moonResources.shouldDrawCorona(useMoon, moon)) {
        moonResources.feedCorona(true, moon);
        gl.drawArrays(gl.POINTS, 0, particleCount);
        moonResources.feedCorona(false, moon);
      }
    },
    dispose,
  };
}
