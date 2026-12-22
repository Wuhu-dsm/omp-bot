/** 严格检查 Fork 相对上游发行包改动的 TypeScript 模块；零改动时直接通过。 */
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const root = process.env.OMP_CATALOG_ROOT ?? process.env.M0_ROOT;
if (!root) throw new Error("请指定隔离安装目录 OMP_CATALOG_ROOT");
const extra = process.argv.slice(2);
if (extra.length === 0) {
	console.log("OMP 与原版 19.8.9 零差异，跳过额外类型检查");
	process.exit(0);
}
const packages = resolve(root, "node_modules/@oh-my-pi");
const requireFrom = createRequire(resolve(process.env.OMP_TYPES_ROOT ?? root, "package.json"));
const ts: typeof import("typescript") = requireFrom("typescript");
const files = Array.from(new Set(extra), file => join(packages, file));
const options: import("typescript").CompilerOptions = {
	target: ts.ScriptTarget.ES2024,
	module: ts.ModuleKind.ESNext,
	moduleResolution: ts.ModuleResolutionKind.Bundler,
	jsx: ts.JsxEmit.ReactJSX,
	jsxImportSource: "@oh-my-pi/pi-tui",
	strict: true,
	noImplicitOverride: true,
	noFallthroughCasesInSwitch: true,
	verbatimModuleSyntax: true,
	skipLibCheck: true,
	noEmit: true,
	types: [requireFrom.resolve("@types/bun/package.json").replace(/package\.json$/, "index.d.ts")],
	paths: {
		"@oh-my-pi/pi-catalog": [join(packages, "pi-catalog/src/index.ts")],
		"@oh-my-pi/pi-catalog/*": [join(packages, "pi-catalog/src/*")],
		"@oh-my-pi/pi-tui": [join(packages, "pi-tui/src/index.ts")],
		"@oh-my-pi/pi-tui/*": [join(packages, "pi-tui/src/*")],
		"@oh-my-pi/pi-wire": [join(packages, "pi-wire/src/index.ts")],
		"@oh-my-pi/pi-wire/*": [join(packages, "pi-wire/src/*")],
	},
};

const assets = join(packages, "omp-assets.d.ts");
const host = ts.createCompilerHost(options);
const load = host.getSourceFile;
host.getSourceFile = (name, version, ...args) => resolve(name) === assets
	? ts.createSourceFile(name, 'declare module "*.md" { const content: string; export default content; }', ts.ScriptTarget.ES2024)
	: load(name, version, ...args);
const program = ts.createProgram([...files, assets], options, host);
const issues = [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics()];
for (const file of files) {
	const source = program.getSourceFile(file);
	if (!source) throw new Error("找不到改动文件 " + file);
	issues.push(...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source));
}
if (issues.length) {
	console.error(ts.formatDiagnostics(issues, host));
	process.exitCode = 1;
} else {
	console.log("OMP Fork 改动文件通过严格类型检查", files.length);
}
