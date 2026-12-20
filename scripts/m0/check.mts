/** 只检查 M0 改动的上游模块。发行包附带旧的 TUI 声明，须直接解析新版源码。 */
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

if (!process.env.M0_ROOT) throw new Error("请指定安装实验副本的 M0_ROOT");
const packages = resolve(process.env.M0_ROOT, "node_modules/@oh-my-pi");
const requireFrom = createRequire(resolve(process.env.M0_TYPES_ROOT ?? ".", "package.json"));
const ts: typeof import("typescript") = requireFrom("typescript");
const files = Array.from(new Set([
	"pi-coding-agent/src/rpc.ts",
	"pi-coding-agent/src/main.ts",
	"pi-coding-agent/src/modes/interactive-mode.ts",
	"pi-coding-agent/src/ui/overlays/panels/approval-dialog.tsx",
	"pi-tui/src/host.ts",
	"pi-tui/src/term/projection.ts",
	// 独立实验只追加各自改动的上游文件，不改变 M0 默认检查集合。
	...process.argv.slice(2),
]), file => join(packages, file));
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
		// Effort 是 const enum。模型与档位必须同时解析源码，否则会生成两个类型身份。
		"@oh-my-pi/pi-catalog": [join(packages, "pi-catalog/src/index.ts")],
		"@oh-my-pi/pi-catalog/*": [join(packages, "pi-catalog/src/*")],
		"@oh-my-pi/pi-tui": [join(packages, "pi-tui/src/index.ts")],
		"@oh-my-pi/pi-tui/*": [join(packages, "pi-tui/src/*")],
	},
};

// 发布包未包含上游 types/assets，按 19.8.6 的声明为计划提示词提供字符串类型。
const assets = join(packages, "m0-assets.d.ts");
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
	console.log("OMP 改动文件通过严格类型检查", files.length);
}
