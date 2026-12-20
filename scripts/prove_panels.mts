/** mounted_panel_frames 的隔离对端。组件、TSP 投影、事件分派和授权均来自同一 OMP 发行包。 */
import { strict as assert } from "node:assert";
import { createInterface } from "node:readline";
import { resolve } from "node:path";

const root = resolve(process.env.M0_ROOT!, "node_modules/@oh-my-pi");
const agent = (path: string) => import(resolve(root, "pi-coding-agent/src", path));
const tui = (path: string) => import(resolve(root, "pi-tui/src", path));
const ternSource = process.env.OMP_TEST_TERN ?? resolve(import.meta.dir, "../vendor/oh-my-pi/packages/tui/test/native/fake-tern.ts");
const { FakeTern, ManualClock } = await import(ternSource);
const { NativeBackend } = await tui("native/backend.ts");
const { TspConnection } = await tui("native/connection.ts");
const { setNativeRenderingForTest } = await tui("host.ts");
const { createSurface, signal } = await tui("index.ts");
const { jsx } = await tui("jsx-runtime.ts");
const { connectRoot, inspectInput, receiveBound } = await tui("driver/ownership.ts");
const { PauseScreen, PAUSE_SHEET } = await agent("ui/overlays/panels/pause-screen.tsx");
const { sheetView } = await agent("ui/overlays/sheet.tsx");
const { BorderedLoader } = await agent("ui/overlays/panels/bordered-loader.tsx");
const { ErrorBanner } = await agent("ui/overlays/panels/error-banner.tsx");
const { AdvisorMessage } = await agent("ui/transcript/messages/advisor-message.tsx");
const { SkillMessage } = await agent("ui/transcript/messages/skill-message.tsx");
const { AssistantMessageBlock } = await agent("ui/transcript/messages/assistant-message.tsx");
const { StatusNotice } = await agent("ui/transcript/messages/notices.tsx");
const { UpdateNotice } = await agent("modes/interactive/update-notice.tsx");

setNativeRenderingForTest(true);
connectRoot(() => "test");
const binding = inspectInput().binding;
const incoming = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const kinds = "col,row,text,md,editor,button,kbd,tool,overlay,card,list,item,picker".split(",");
const callbacks: string[] = [];
const expanded = signal(false);
const onToggle = (value: boolean) => {
    callbacks.push("toggle:" + value);
    expanded.set(value);
};
const on = (name: string) => () => callbacks.push(name);
const notes = ["blocker", "concern", "note", "nit"].map((severity, i) =>
    ({ advisor: "校对", severity, note: "建议" + (i + 1) }));
const message = {
    role: "assistant", content: [], timestamp: 1, provider: "localtest", model: "test",
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } },
    stopReason: "error", errorMessage: "503 服务暂不可用",
};
const cases = {
    advisor: () => ({ main: AdvisorMessage({ details: { notes }, expanded, onToggle }) }),
    single: () => ({ main: AdvisorMessage({ details: { notes: [{note:"单条建议"}] }, expanded, onToggle }) }),
    skill: () => ({ main: SkillMessage({
        details: { name: "lint", args: "检查提交", lineCount: 7 }, content: "技能具体内容", expanded, onToggle,
    }) }),
    failed: () => ({ main: AssistantMessageBlock({ model: { message, finalized: true } }) }),
    update: () => ({ main: UpdateNotice({ version: "19.9.9" }) }),
    toast: () => ({ main: StatusNotice({ message: "已保存", delivery: "success" }) }),
    error: () => ({ dock: ErrorBanner({ message: "服务不可用\n检查本地模型地址。", onDismiss: on("dismiss") }) }),
    loader: () => ({ dock: BorderedLoader({ message: "Sharing session...", onAbort: on("cancel") }) }),
    pause: () => ({ layer: sheetView(true, PAUSE_SHEET, PauseScreen({
        sessionName: "隔离会话", since: () => 0, work: () => ({ unsettledTurns: 1, unfinishedJobs: 2 }),
        onResume: on("resume"),
    })) }),
};

for (const [name, template] of Object.entries(cases)) {
    const clock = new ManualClock();
    const tern = new FakeTern({ kinds, cols: 132, features: ["settle"], credits: 12 });
    const opening = TspConnection.connect(tern, { clock });
    tern.pump();
    const connection = await opening;
    const sf = "s:" + name;
    expanded.set(false);
    callbacks.length = 0;
    const surface = createSurface(() => ({
        dock: jsx("editor", { sendable: true, text: "", cursor: 0 }), ...template(),
    }));
    const backend = new NativeBackend({ surface, id: sf });
    backend.start(connection);
    function pump() {
        for (let i = 0; i < 20; i++) { clock.advance(0); tern.pump(); }
        assert.deepEqual(tern.errors, []);
    }
    const steps = name === "advisor" || name === "skill" || name === "error" ? 2 : 1;
    for (let step = 0; step < steps; step++) {
        pump();
        const nodes = [...tern.doc(sf).nodes.values()].slice(1).map(({ id, p, k, parent }) => ({ id, p, k, parent }));
        if (name === "error") {
            const banner = nodes.find(n => n.p.role === "omp.errorBanner");
            assert.equal(banner.p.align, step ? "start" : "center");
        }
        const frame = { op: "bind", nodes, sf, binding, s: tern.frames.length };
        console.log(JSON.stringify({ sample: step ? name + "-open" : name, frame }));
        const reply = await incoming.next();
        assert(!reply.done, "Rune 测试提前结束");
        const intent = JSON.parse(reply.value);
        if (intent !== null) {
            receiveBound({type: "tsp", verb: "e", params: intent.binding, body: JSON.stringify(intent.event)},
                (input: unknown) => tern.input(input));
            pump();
        }
        assert.equal(inspectInput().rejected, 0);
    }
    const expected: Record<string, string[]> = {
        advisor: ["toggle:true","toggle:false"], skill: ["toggle:true","toggle:false"],
        error: ["dismiss"], loader: ["cancel"], pause: ["resume"],
    };
    assert.deepEqual(callbacks, expected[name] ?? []);
    console.log(JSON.stringify({ checked: name, callbacks }));
    backend.dispose();
    connection.close();
    surface.dispose();
}
process.stdin.destroy();
