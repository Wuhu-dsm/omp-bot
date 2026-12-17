import * as fs from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { createWorkerNativeBuildPlugin } from "../packages/worker/src/adapter/worker-native-build.ts";

/** 官方编译排除的按需向量嵌入重型依赖（源自上游 compile-binary.ts）。 */
const COMPILED_EXTERNAL_DEPENDENCIES = [
  "@huggingface/transformers",
  "fastembed",
  "onnxruntime-node",
];

/** 构建产物与编译性能元信息。 */
export interface WorkerBuildManifest {
  /** 编译完成时间（ISO 字符串）。 */
  builtAt: string;
  /** 编译使用的 Bun 版本号。 */
  bunVersion: string;
  /** 目标编译平台。 */
  target: string;
  /** 锁定的 @oh-my-pi/pi-coding-agent 版本号。 */
  ompVersion: string;
  /** 嵌入压缩级别（zstd level）。 */
  zstdLevel: number;
  /** 本次是否命中本地 zstd 压缩缓存。 */
  zstdCacheHit: boolean;
  /** 输出可执行文件相对路径。 */
  outfile: string;
  /** 原始 .node 原生插件字节数。 */
  nativeAddonRawBytes: number;
  /** zstd 压缩后的 .node 字节数。 */
  nativeAddonZstdBytes: number;
  /** 最终单文件可执行程序字节数。 */
  exeBytes: number;
  /** zstd 压缩或读取缓存耗时（毫秒）。 */
  zstdCompressMs: number;
  /** Bun.build --compile 耗时（毫秒）。 */
  bunBuildMs: number;
  /** 总构建耗时（毫秒）。 */
  totalBuildMs: number;
}

/** 使用锁定版 SDK 的惰性模块表，让编译产物和源码共享扩展导入语义。 */
async function extensionImports(workerDir: string): Promise<Bun.BunPlugin> {
  const generator = path.join(workerDir, "node_modules/@oh-my-pi/pi-coding-agent/scripts/legacy-pi-virtual-module.ts");
  const { createLegacyPiVirtualModulePlugin } = await import(generator);
  return createLegacyPiVirtualModulePlugin();
}

/** 校验当前运行的 Bun 版本是否满足 >= 1.4.4。 */
function assertMinBunVersion(current: string): void {
  const parts = current.split(".").map((n) => Number.parseInt(n, 10));
  const [major = 0, minor = 0, patch = 0] = parts;
  const ok =
    major > 1 ||
    (major === 1 && minor > 4) ||
    (major === 1 && minor === 4 && patch >= 4);
  if (!ok) {
    throw new Error(
      `当前 Bun 版本为 ${current}，OMP 19.6.1 要求 Bun >= 1.4.4`,
    );
  }
}

/** 跨平台单文件编译目标映射项。 */
interface PlatformBuildSpec {
  /** 平台架构短标识（如 win32-x64）。 */
  platformTag: string;
  /** Bun.build --compile 目标名（ARM64 无 -baseline 后缀）。 */
  compileTarget: Bun.Build.CompileTarget;
  /** 输出可执行文件后缀（Windows 为 .exe，其余为空）。 */
  exeExt: string;
}

/** 支持的 6 个官方预编译平台映射表。 */
const PLATFORM_BUILD_SPECS: Record<string, PlatformBuildSpec> = {
  "win32-x64": {
    platformTag: "win32-x64",
    compileTarget: "bun-windows-x64-baseline",
    exeExt: ".exe",
  },
  "win32-arm64": {
    platformTag: "win32-arm64",
    compileTarget: "bun-windows-arm64" as Bun.Build.CompileTarget,
    exeExt: ".exe",
  },
  "darwin-arm64": {
    platformTag: "darwin-arm64",
    compileTarget: "bun-darwin-arm64",
    exeExt: "",
  },
  "darwin-x64": {
    platformTag: "darwin-x64",
    compileTarget: "bun-darwin-x64-baseline",
    exeExt: "",
  },
  "linux-x64": {
    platformTag: "linux-x64",
    compileTarget: "bun-linux-x64-baseline",
    exeExt: "",
  },
  "linux-arm64": {
    platformTag: "linux-arm64",
    compileTarget: "bun-linux-arm64",
    exeExt: "",
  },
};

/** 解析目标平台标识（默认当前宿主机 platform-arch）。 */
function resolvePlatformSpec(argv: string[]): PlatformBuildSpec {
  const idx = argv.indexOf("--platform");
  const key =
    idx !== -1 && argv[idx + 1]
      ? argv[idx + 1]!
      : `${process.platform}-${process.arch}`;
  const spec = PLATFORM_BUILD_SPECS[key];
  if (!spec) {
    throw new Error(
      `不支持的编译平台：${key}（支持：${Object.keys(PLATFORM_BUILD_SPECS).join(", ")}）`,
    );
  }
  return spec;
}

/** 生成用于 Bun.build({ files }) 内存覆写的原生插件嵌入清单。 */
async function buildEmbeddedNativeFiles(
  workerDir: string,
  cacheDir: string,
  spec: PlatformBuildSpec,
  zstdLevel: number,
): Promise<{
  /** 传给 Bun.build({ files }) 的虚拟文件映射。 */
  files: Record<string, string | Uint8Array>;
  /** 锁定版本号。 */
  version: string;
  /** 原始 .node 体积。 */
  rawBytes: number;
  /** 压缩后体积。 */
  zstdBytes: number;
  /** 压缩耗时。 */
  compressMs: number;
  /** 是否命中缓存。 */
  cacheHit: boolean;
}> {
  const workerReq = createRequire(path.join(workerDir, "package.json"));
  const nativesPkgPath = workerReq.resolve("@oh-my-pi/pi-natives/package.json");
  const nativesPkg = JSON.parse(await fs.readFile(nativesPkgPath, "utf-8")) as {
    version: string;
  };
  const nativeDir = await fs.realpath(
    path.join(path.dirname(nativesPkgPath), "native"),
  );

  // 通过 @oh-my-pi/pi-natives 自身的 optionalDependencies 解析当前平台叶包
  const nativesReq = createRequire(nativesPkgPath);
  const leafPkgPath = nativesReq.resolve(
    `@oh-my-pi/pi-natives-${spec.platformTag}/package.json`,
  );
  const filename = `pi_natives.${spec.platformTag}.node`;
  const addonPath = path.join(path.dirname(leafPkgPath), filename);
  const addonBytes = await fs.readFile(addonPath);

  // 校验官方版本哨兵，避免误打包版本漂移的原生插件
  const sentinelPath = path.join(nativeDir, "version-sentinel.js");
  const sentinel = (await import(sentinelPath)) as {
    containsVersionStamp: (buf: Buffer, version: string) => boolean;
    containsLegacyVersionSentinel: (buf: Buffer, version: string) => boolean;
  };
  if (
    !sentinel.containsVersionStamp(addonBytes, nativesPkg.version) &&
    !sentinel.containsLegacyVersionSentinel(addonBytes, nativesPkg.version)
  ) {
    throw new Error(
      `原生插件 ${addonPath} 版本哨兵与 ${nativesPkg.version} 不匹配`,
    );
  }

  const hash = Bun.hash.xxHash64(addonBytes).toString(16).padStart(16, "0");
  await fs.mkdir(cacheDir, { recursive: true });
  const cacheFile = path.join(
    cacheDir,
    `${filename}-${nativesPkg.version}-${hash}-z${zstdLevel}.zst`,
  );

  const t0 = performance.now();
  let zstdFrame: Uint8Array;
  let cacheHit = false;
  try {
    zstdFrame = new Uint8Array(await fs.readFile(cacheFile));
    cacheHit = true;
  } catch {
    zstdFrame = await Bun.zstdCompress(addonBytes, { level: zstdLevel });
    await fs.writeFile(cacheFile, zstdFrame);
  }
  const compressMs = Math.round(performance.now() - t0);

  const manifestJs = `import zstdPath from ${JSON.stringify(`./${filename}.zst`)} with { type: "file" };

export const embeddedAddon = {
  platformTag: ${JSON.stringify(spec.platformTag)},
  version: ${JSON.stringify(nativesPkg.version)},
  file: {
    filename: ${JSON.stringify(filename)},
    size: ${addonBytes.byteLength},
    hash: ${JSON.stringify(hash)},
    zstdPath,
  },
};
`;

  return {
    files: {
      [path.join(nativeDir, `${filename}.zst`)]: zstdFrame,
      [path.join(nativeDir, "embedded-addon.js")]: manifestJs,
    },
    version: nativesPkg.version,
    rawBytes: addonBytes.byteLength,
    zstdBytes: zstdFrame.byteLength,
    compressMs,
    cacheHit,
  };
}

/** 解析命令行可选 zstd 压缩等级参数（默认 19 对齐上游发布配置）。 */
function parseZstdLevel(argv: string[]): number {
  const idx = argv.indexOf("--zstd-level");
  if (idx === -1) {
    return 19;
  }
  const parsed = Number.parseInt(argv[idx + 1] ?? "", 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 22) {
    throw new Error("非法的 --zstd-level 参数（范围 1..22）");
  }
  return parsed;
}

/** 编译当前或指定平台的单文件受管 Worker 可执行程序。 */
async function buildWorker(): Promise<void> {
  assertMinBunVersion(Bun.version);
  const totalStart = performance.now();
  const argv = process.argv.slice(2);
  const zstdLevel = parseZstdLevel(argv);
  const spec = resolvePlatformSpec(argv);

  const repoRoot = path.resolve(import.meta.dir, "..");
  const workerDir = path.join(repoRoot, "packages", "worker");
  const outputIndex = argv.indexOf("--out-dir");
  const outDir = outputIndex < 0 ? path.join(repoRoot, "dist", "worker") : path.resolve(argv[outputIndex + 1]);
  const cacheDir = path.join(repoRoot, "dist", "worker", ".cache");
  await fs.mkdir(outDir, { recursive: true });
  const outputRoot = await fs.realpath(outDir);
  const outfile = path.join(outputRoot, `omp-bot-worker${spec.exeExt}`);

  console.log(
    `[build-worker] Bun ${Bun.version} | 平台 ${spec.platformTag} | 准备官方 pi_natives (zstd level=${zstdLevel})...`,
  );
  const embedded = await buildEmbeddedNativeFiles(
    workerDir,
    cacheDir,
    spec,
    zstdLevel,
  );
  console.log(
    `[build-worker] 原生插件 ${(embedded.rawBytes / 1024 / 1024).toFixed(2)} MiB -> ${(embedded.zstdBytes / 1024 / 1024).toFixed(2)} MiB (${embedded.compressMs} ms, cacheHit=${embedded.cacheHit})`,
  );

  const buildStart = performance.now();
  const target = spec.compileTarget;
  // Windows 上 Bun 把临时可执行文件移到另一盘符时会返回 EPERM，并可能留下半成品。
  const temp = path.resolve(tmpdir());
  const crossVolume = process.platform === "win32" && path.parse(temp).root.toLowerCase() !== path.parse(outputRoot).root.toLowerCase();
  const stage = crossVolume ? await fs.mkdtemp(path.join(temp, "omp-worker-")) : undefined;
  const compiled = stage ? path.join(stage, path.basename(outfile)) : outfile;
  const extensionPlugin = await extensionImports(workerDir);
  const compile = () => Bun.build({
    entrypoints: [path.join(workerDir, "src", "main.ts")],
    root: repoRoot,
    external: [...COMPILED_EXTERNAL_DEPENDENCIES],
    files: embedded.files,
    plugins: [extensionPlugin, createWorkerNativeBuildPlugin()],
    define: {
      "process.env.PI_COMPILED": JSON.stringify("true"),
    },
    format: "esm",
    bytecode: true,
    splitting: true,
    naming: { chunk: "chunks/[dir]/[name]-[hash].[ext]" },
    minify: { identifiers: false, keepNames: true },
    compile: {
      target,
      outfile: compiled,
      autoloadBunfig: false,
      autoloadDotenv: false,
      autoloadTsconfig: false,
      autoloadPackageJson: false,
    },
    throw: false,
  });
  let bunBuildMs: number;
  // Windows 版 Bun 在当前工作目录写入完整镜像，再重命名到编译目标。
  const cwd = process.cwd();
  const changeDrive = process.platform === "win32" && path.parse(cwd).root.toLowerCase() !== path.parse(compiled).root.toLowerCase();
  try {
    if (changeDrive) process.chdir(path.dirname(compiled));
    const result = await compile();
    bunBuildMs = Math.round(performance.now() - buildStart);
    if (!result.success) {
      const detail = result.logs.map((log) => log.message).join("\n");
      throw new Error(`Bun.build 编译失败：\n${detail}`);
    }
    if (stage) {
      const pending = `${outfile}.${process.pid}.tmp`;
      try {
        await fs.copyFile(compiled, pending);
        await fs.rename(pending, outfile);
      } finally {
        await fs.rm(pending, { force: true });
      }
    }
  } finally {
    if (changeDrive) process.chdir(cwd);
    if (stage) await fs.rm(stage, { recursive: true, force: true });
  }

  const stat = await fs.stat(outfile);
  const totalBuildMs = Math.round(performance.now() - totalStart);
  const manifest: WorkerBuildManifest = {
    builtAt: new Date().toISOString(),
    bunVersion: Bun.version,
    target,
    ompVersion: embedded.version,
    zstdLevel,
    zstdCacheHit: embedded.cacheHit,
    outfile: path.relative(repoRoot, path.join(outDir, path.basename(outfile))).replace(/\\/g, "/"),
    nativeAddonRawBytes: embedded.rawBytes,
    nativeAddonZstdBytes: embedded.zstdBytes,
    exeBytes: stat.size,
    zstdCompressMs: embedded.compressMs,
    bunBuildMs,
    totalBuildMs,
  };

  await fs.writeFile(
    path.join(outDir, "build-manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf-8",
  );

  console.log(
    `[build-worker] 编译成功 -> ${manifest.outfile} (${(stat.size / 1024 / 1024).toFixed(2)} MiB, Bun编译 ${bunBuildMs} ms, 总耗时 ${totalBuildMs} ms)`,
  );
}

await buildWorker();
