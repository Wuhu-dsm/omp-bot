import { expect, it } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resetSettingsForTest } from "@oh-my-pi/pi-coding-agent/config/settings";
import { invokeEvalPrelude, type EvalPreludeContext } from "@oh-my-pi/pi-coding-agent/eval/preludes";
import { COMPUTER_PRELUDE, switchPrelude } from "@oh-my-pi/pi-coding-agent/eval/mentionable-preludes";
import { cfgComputerTakeover, cfgToolsApproval } from "@oh-my-pi/pi-coding-agent/tools/settings";
import type { EventBody, ToolEventPayload, UiRequestBody } from "@omp-bot/protocol";
import { computerInvocationContext, resolveComputerConsentCopy } from "./computer-approval.ts";
import { ComputerTrace } from "./computer-trace.ts";
import { openDesktopSession } from "./session-bootstrap.ts";
import { createProtocolUiContext } from "./ui-bridge.ts";

it("只有 S2 根会话可受桌面偏好启停，四种策略改用原生声明且不替换工具目录", async () => {
  const isolated = process.env.OMP_DESKTOP_COMPUTER_TEST_ROOT;
  if (!isolated) {
    const root = await mkdtemp(join(tmpdir(), "omp-computer-policy-"));
    try {
      const child = Bun.spawn([process.execPath, "--no-env-file", "test", import.meta.path], {
        env: { ...process.env, OMP_DESKTOP_COMPUTER_TEST_ROOT: root },
        stdout: "pipe", stderr: "pipe", timeout: 12_000, windowsHide: true,
      });
      const [code, stderr, stdout] = await Promise.all([child.exited, new Response(child.stderr).text(), new Response(child.stdout).text()]);
      if (code !== 0) throw new Error(stderr + stdout);
    } finally { await rm(root, { recursive: true, force: true }); }
    return;
  }
  const provider = "computer-offline-fixture";
  for (const requireS2 of [true, false]) {
    resetSettingsForTest();
    const cwd = join(isolated, requireS2 ? "s2" : "legacy");
    const agentDir = join(cwd, "agent");
    const config = { computer: { enabled: true, takeover: "always" }, eval: { js: true, py: false }, launch: { enabled: false } };
    await mkdir(join(cwd, ".omp"), { recursive: true });
    await Bun.write(join(cwd, ".omp", "config.yml"), JSON.stringify(config));
    await Bun.write(join(agentDir, "config.yml"), JSON.stringify(config));
    await Bun.write(join(agentDir, "models.yml"), JSON.stringify({ providers: { [provider]: {
      api: "openai-completions", baseUrl: "http://127.0.0.1:1/v1", apiKey: "offline-fixture-only",
      models: [{ id: "fixture", name: "离线夹具", contextWindow: 32000, maxTokens: 4096 }],
    } } }));
    const onUiRequest = async () => ({ cancelled: true });
    const { session, toolPolicy, modelRegistry } = await openDesktopSession({ cwd, agentDir, requireS2, onUiRequest, onEvent() {} }, {
      provider, modelId: "fixture", ...(requireS2 ? {} : { computer: { enabled: true, takeover: "always" } }),
    });
    const ui = createProtocolUiContext(onUiRequest, text => text);
    const getComputer = () => session.getEvalPreludes().find(({ name }) => name === "computer");
    const advertised = () => session.getAdvertisedEvalPreludes().some(({ name }) => name === "computer");
    try {
      await toolPolicy.bind(session, ui);
      expect(getComputer()).toBeUndefined();
      expect(advertised()).toBe(false);
      expect(switchPrelude(session, COMPUTER_PRELUDE, true)).toBe(false);
      const tools = session.getActiveToolNames();
      expect(tools).not.toContain("computer");
      for (const takeover of ["fallback", "foreground", "always", "refuse"] as const) {
        await toolPolicy.setComputer({ enabled: true, takeover });
        await toolPolicy.bind(session, ui);
        expect(session.getActiveToolNames()).toEqual(tools);
        if (!requireS2) {
          expect(advertised()).toBe(false);
          expect(getComputer()).toBeUndefined();
          continue;
        }
        expect(advertised()).toBe(true);
        expect(cfgComputerTakeover.get(session.settings)).toBe(takeover);
        const prelude = getComputer()!;
        const classify = (args: unknown) => typeof prelude.approval === "function"
          ? prelude.approval(args, undefined, { prompts: false }) : prelude.approval;
        expect(classify({ action: "capabilities" })).toBe("read");
        expect(classify({ action: "run", read_only: true })).toBe("read");
        expect(classify({ action: "run" })).toBe("exec");
      }
      if (requireS2) {
        const broker = session.extensionRunner!.approvalBroker;
        const settings = session.settings;
        const toolSession: EvalPreludeContext["session"] = {
          cwd, settings, hasUI: true, getSessionId: () => session.sessionId, getEvalPreludes: () => session.getEvalPreludes(),
          getSessionFile: () => session.sessionManager.getSessionFile() ?? null, getSessionSpawns: () => "",
        };
        const context: NonNullable<EvalPreludeContext["context"]> = {
          ui, settings, hasUI: true, approvalBroker: broker, modelRegistry, sessionManager: session.sessionManager,
          model: session.model, isIdle: () => !session.isStreaming, hasQueuedMessages: () => session.queuedMessageCount > 0,
          abort: () => { void session.abort(); },
        };
        const base: EvalPreludeContext = { session: toolSession, toolCallId: "computer-call", parentToolCallId: "eval-parent", context };
        // 19.7.1 原生 supervisor 仅认 deny、其余 7 类敏感确认均须走桌面 ui.confirm，并按类别区分中文标题且不泄露原文。
        const received: UiRequestBody[] = [];
        const consentUi = createProtocolUiContext(async (request) => {
          received.push(request);
          return { cancelled: false, value: false };
        }, text => text);
        const wrapped = computerInvocationContext({ ...base, context: { ...context, ui: consentUi } },
          toolPolicy.computerTrace!, new AbortController().signal);
        for (const [sdkTitle, expectedTitle] of [
          ["Allow foreground computer control?", "允许前台接管键鼠？"],
          ["Capture this exact screen target?", "允许截取指定屏幕目标？"],
          ["Allow continuous screen capture?", "允许连续截取画面？"],
          ["Send this gesture to the selected window?", "允许向所选窗口发送此手势？"],
          ["Paste this exact content into the selected field?", "允许向所选字段粘贴内容？"],
          ["Read this connected remote viewer window?", "允许读取此远端视图窗口？"],
          ["Record machine-wide audio output?", "允许录制系统全局音频？"],
          ["Future consent prompt?", "允许此项敏感电脑操作？"],
        ] as const) {
          expect(await wrapped.context!.ui!.confirm(sdkTitle, "secret clipboard text")).toBe(false);
          const last = received.at(-1)!;
          expect(last.title).toBe(expectedTitle);
          expect(last.message).not.toContain("secret clipboard text");
        }
        // select 审批同步透传 19.7.1 原生 toolCallId 与 parentToolCallId。
        await consentUi.select("允许操作？", ["允许", "拒绝"], {
          approval: true, toolCallId: "inner-call", parentToolCallId: "eval-parent",
        });
        expect(received.at(-1)).toMatchObject({
          method: "select",
          meta: { approval: true, toolCallId: "inner-call", parentToolCallId: "eval-parent" },
        });

        // 使用真实 SDK 的 Eval prelude 批准代理。close 在没有工作进程时为只释放资源，不触屏。
        cfgToolsApproval.override(settings, { computer: "prompt" });
        for (const allowed of [false, true]) {
          const directUi = createProtocolUiContext(async () => ({ cancelled: false, value: allowed }), text => text);
          const close = invokeEvalPrelude("computer", { action: "close" }, {
            ...base, toolCallId: `native-close-${allowed}`, context: { ...context, ui: directUi },
          });
          if (allowed) expect((await close).content).toEqual([{ type: "text", text: "Closed computer session" }]);
          else await expect(close).rejects.toThrow("denied by user: computer");
        }
        const signalAtDialog = Promise.withResolvers<AbortSignal>();
        const response = Promise.withResolvers<{ cancelled: boolean; value: boolean }>();
        const confirmation = createProtocolUiContext(async (request, signal) => {
          expect(request).toMatchObject({ method: "confirm", title: "允许本次电脑操作？",
            meta: { approval: true, toolName: "computer", toolCallId: "eval-parent" } });
          signalAtDialog.resolve(signal!);
          return response.promise;
        }, text => text);
        const call: EvalPreludeContext = { ...base, context: { ...context, ui: confirmation } };
        const closed = invokeEvalPrelude("computer", { action: "close" }, call);
        const signal = await Promise.race([signalAtDialog.promise, closed.then(() => {
          throw new Error("电脑操作未请求批准即结束");
        })]);
        expect(broker.list()).toEqual([]);
        const disabling = toolPolicy.setComputer({ enabled: false, takeover: "refuse" });
        expect(getComputer()).toBeUndefined();
        await disabling;
        expect(signal.aborted).toBe(true);
        response.resolve({ cancelled: false, value: true });
        await expect(closed).rejects.toThrow();
      }
      await toolPolicy.setComputer({ enabled: false, takeover: "always" });
      await toolPolicy.bind(session, ui);
      expect(getComputer()).toBeUndefined();
      expect(advertised()).toBe(false);
    } finally {
      toolPolicy.dispose();
      await session.dispose();
    }
  }
}, 25_000);

it("19.7.0/19.7.1 电脑操作新方法（captureScoped、frames、presentCanvas、systemAudio）准确归类且截图可归属", async () => {
  expect(resolveComputerConsentCopy("Record machine-wide audio output?").source).toBe("audio");
  expect(resolveComputerConsentCopy("Allow continuous screen capture?").source).toBe("frames");
  const trace = new ComputerTrace();
  const updates: EventBody[] = [];
  const detach = trace.bind(event => updates.push(event));
  try {
    trace.start("eval-1");
    const blobRef = `blob:sha256:${"a".repeat(64)}`;
    const fakeSession = {} as EvalPreludeContext["session"];
    await trace.invoke(
      { action: "call", chain: [{ method: "window", args: ["win-1"] }, { method: "captureScoped", args: [] }] },
      { session: fakeSession, toolCallId: "step-1", parentToolCallId: "eval-1" },
      async () => ({ content: [{ type: "image", data: blobRef, mimeType: "image/png" }], details: {} }),
    );
    await trace.invoke(
      { action: "call", chain: [{ method: "window", args: ["win-1"] }, { method: "presentCanvas", args: [] }] },
      { session: fakeSession, toolCallId: "step-2", parentToolCallId: "eval-1" },
      async () => ({ content: [{ type: "text", text: "ok" }], details: {} }),
    );
    await trace.invoke(
      { action: "call", chain: [{ method: "systemAudio.record", args: [] }] },
      { session: fakeSession, toolCallId: "step-3", parentToolCallId: "eval-1" },
      async () => ({ content: [{ type: "text", text: "ok" }], details: {} }),
    );
    const payload: ToolEventPayload = {};
    trace.finish("eval-1", [{ type: "image", data: blobRef, mimeType: "image/png" }], false, payload);
    expect(payload.computer?.map(item => item.action)).toEqual(["screenshot", "canvas", "audio"]);
    expect(payload.computer?.[0]?.capture).toBeUndefined();
    expect(payload.computer?.[0]?.images).toEqual([{ ref: blobRef, mimeType: "image/png" }]);
    expect(updates.length).toBeGreaterThan(0);
  } finally {
    detach();
  }
});
