/**
 * Compile the locked @oh-my-pi/pi-coding-agent npm dist bundle into a
 * standalone Bun executable with bytecode precompilation and all dist assets
 * embedded under B:\~BUN\root\ (zero modification to upstream files).
 */
import * as fs from "node:fs";
import * as path from "node:path";

const [sourceRoot, outfile, target] = process.argv.slice(2);
if (!sourceRoot || !outfile || !target) {
	console.error("Usage: bun compile_bundle.mts <sourceRoot> <outfile> <target>");
	process.exit(1);
}

const agentDir = path.join(sourceRoot, "node_modules", "@oh-my-pi", "pi-coding-agent");
const distDir = path.join(agentDir, "dist");
const pkg = JSON.parse(fs.readFileSync(path.join(agentDir, "package.json"), "utf8")) as { version: string };
const cliEntry = path.join(distDir, "cli.js");
const assetFiles = fs
	.readdirSync(distDir, { withFileTypes: true })
	.filter(entry => entry.isFile() && entry.name !== "cli.js")
	.map(entry => entry.name)
	.sort();

// Synthetic in-memory wrapper so Bun embeds every dist sidecar at its exact
// basename next to the entry module (matching dist/cli.js resolve(import.meta.dir, "./...")).
const wrapperPath = path.join(distDir, ".__omp_bundle_entry.mjs");
const wrapperSource = [
	...assetFiles.map((name, idx) => `import _asset${idx} from ${JSON.stringify(`./${name}`)} with { type: "file" }; void _asset${idx};`),
	`import ${JSON.stringify("./cli.js")};`,
].join("\n");

const out = await Bun.build({
	entrypoints: [wrapperPath],
	files: {
		[wrapperPath]: wrapperSource,
	},
	format: "esm",
	bytecode: true,
	splitting: true,
	external: ["@huggingface/transformers", "fastembed", "onnxruntime-node"],
	define: {
		"process.env.PI_COMPILED": JSON.stringify("true"),
	},
	naming: {
		chunk: "chunks/[dir]/[name]-[hash].[ext]",
		asset: "[name].[ext]",
	},
	minify: {
		identifiers: false,
		keepNames: true,
	},
	compile: {
		execArgv: [`--user-agent=omp/${pkg.version}`],
		outfile,
		target: target as Bun.Build.CompileTarget,
		autoloadBunfig: false,
		autoloadDotenv: false,
		autoloadTsconfig: false,
		autoloadPackageJson: false,
	},
	throw: false,
});

if (!out.success) {
	for (const log of out.logs) console.error(log.level, log.message);
	process.exit(1);
}

console.log(
	JSON.stringify({
		ompVersion: pkg.version,
		bunVersion: Bun.version,
		target,
		embeddedAssets: assetFiles,
		outputs: out.outputs.map(o => ({ path: o.path, size: o.size })),
	}),
);
