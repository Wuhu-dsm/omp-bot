import { createLegacyPiVirtualModulePlugin } from "./node_modules/@oh-my-pi/pi-coding-agent/scripts/legacy-pi-virtual-module.ts";

const docs = await Bun.file("./node_modules/@oh-my-pi/pi-coding-agent/dist/docs-index.generated.txt").text();
if (!docs.includes("\n")) throw new Error("OMP 内置文档索引缺少正文");

// 与锁定版 compile-binary.ts 一样在构建时生成 ESM 字节码。原生插件随包提供。
await Bun.build({
    entrypoints: ["./node_modules/@oh-my-pi/pi-coding-agent/src/cli.ts"],
    compile: { outfile: "./dist/omp.exe", executablePath: process.execPath },
    target: "bun",
    format: "esm",
    bytecode: true,
    plugins: [await createLegacyPiVirtualModulePlugin()],
    define: {
        "process.env.PI_COMPILED": JSON.stringify("true"),
        "process.env.PI_DOCS_EMBED": JSON.stringify(docs),
    },
    external: ["@huggingface/transformers", "fastembed", "onnxruntime-node"],
    minify: { whitespace: true, syntax: true, identifiers: true, keepNames: true },
});
