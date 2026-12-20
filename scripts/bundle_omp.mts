import { createLegacyPiVirtualModulePlugin } from "./node_modules/@oh-my-pi/pi-coding-agent/scripts/legacy-pi-virtual-module.ts";

// 与锁定版 compile-binary.ts 一样在构建时生成 ESM 字节码。原生插件随包提供。
await Bun.build({
    entrypoints: ["./node_modules/@oh-my-pi/pi-coding-agent/src/cli.ts"],
    compile: { outfile: "./dist/omp.exe", executablePath: process.execPath },
    target: "bun",
    format: "esm",
    bytecode: true,
    plugins: [await createLegacyPiVirtualModulePlugin()],
    define: { "process.env.PI_COMPILED": JSON.stringify("true") },
    external: ["@huggingface/transformers", "fastembed", "onnxruntime-node"],
    minify: { whitespace: true, syntax: true, identifiers: true, keepNames: true },
});
