// 在真实 OMP 内存驱动上对照终端、原生 TSP 和按需投影，沿用录制及回放格式。
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.env.M0_ROOT!;
const load = (file: string) => import(pathToFileURL(join(root, "node_modules/@oh-my-pi", file)).href);
const { parseRecording, SessionRecorder } = await load("pi-coding-agent/src/stream/recording.ts");
const { playRecording } = await load("pi-coding-agent/src/stream/player.ts");

// 只回放指定测试文件，调用方在独立进程捕获 ANSI 输出。
if (process.argv[2]) {
	const recording = parseRecording(await Bun.file(process.argv[2]).text());
	assert.ok(recording.events.length > 0);
	await playRecording(recording, { speed: 30 });
	process.exit(0);
}

const { StreamRedactor } = await load("pi-coding-agent/src/stream/redactor.ts");
const { createSurface, signal, startHost } = await load("pi-tui/src/index.ts");
const { jsx } = await load("pi-tui/src/jsx-runtime.ts");
const { memoryTerminal } = await load("pi-tui/src/testing/memory-terminal.ts");
const { encodeTspJson } = await load("pi-tui/src/native/apc.ts");
const { currentTheme } = await load("pi-tui/src/theme/runtime.ts");

for (const [name, native, project] of [
	["terminal", false, false], ["tsp", true, false], ["projection", true, true],
] as const) {
	const state = signal("待录制");
	const surface = createSurface(() => ({ main: jsx("text", { children: state }) }));
	const term = memoryTerminal({
		columns: 80, rows: 24,
		onWrite(data: string) {
			if (native && data.includes("\x1b_tsp;q;")) {
				queueMicrotask(() => term.feed(encodeTspJson("r", { r: "hello", v: 1, term: "m0", kinds: ["text"] })));
			}
		},
	});
	const host = await startHost({ surface, theme: currentTheme, driver: term.options, native });
	try {
		assert.equal(host.native, native);
		let observed = 0;
		const path = join(process.cwd(), name + ".ompcast");
		const recorder = await SessionRecorder.start({
			frames: {
				size: () => ({ columns: 80, rows: 24 }),
				onFrame: (callback: (frame: unknown) => void) => host.onFrame((frame: unknown) => {
					observed++;
					callback(frame);
				}, project),
				current: () => undefined,
			},
			redactor: await StreamRedactor.load(process.cwd(), ["m0-private-marker"]),
			title: name,
			path,
		});
		state.set("M0-start m0-private-marker");
		await Bun.sleep(120);
		term.resize(74, 20);
		state.set("M0-end");
		await Bun.sleep(120);
		await recorder.stop();
		const before = observed;
		state.set("已停止");
		await Bun.sleep(60);
		assert.equal(observed, before);
		const text = await Bun.file(path).text();
		const { events } = parseRecording(text);
		const missing = native && !project;
		if (missing) {
			assert.equal(observed, 0);
			assert.equal(events.length, 0);
		} else {
			assert.ok(events.length >= 2, text);
			assert.ok(text.includes("M0-start") && text.includes("M0-end"), text);
			assert.ok(!text.includes("m0-private-marker"), text);
			assert.ok(text.includes("74"), text);
		}
		const out = term.output.join("");
		assert.ok(out.includes("M0-start"), out);
		if (native) assert.ok(!out.replace(/\x1b_[\s\S]*?\x1b\\/g, "").includes("M0-start"));
		console.log(JSON.stringify({ name, observed, events: events.length }));
	} finally {
		await host.stop();
		surface.dispose();
	}
}
