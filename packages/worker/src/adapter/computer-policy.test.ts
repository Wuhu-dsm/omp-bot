import { expect, it } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resetSettingsForTest } from "@oh-my-pi/pi-coding-agent/config/settings";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { invokeEvalPrelude, type EvalPreludeContext } from "@oh-my-pi/pi-coding-agent/eval/preludes";
import { COMPUTER_PRELUDE, switchPrelude } from "@oh-my-pi/pi-coding-agent/eval/mentionable-preludes";
import { cfgComputerTakeover, cfgToolsApproval } from "@oh-my-pi/pi-coding-agent/tools/settings";
import { computerInvocationContext } from "./computer-approval.ts";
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
        // 模拟原生持有接管到达宿主，不创建系统桌面会话、不发送输入。
        cfgToolsApproval.override(settings, { "computer.control": " ALLOW " });
        const wrapped = computerInvocationContext(base, toolPolicy.computerTrace!, new AbortController().signal);
        const narrowed = wrapped.context!.settings as unknown as AgentSession["settings"];
        expect(cfgToolsApproval.get(narrowed)).toMatchObject({ "computer.control": "prompt" });
        expect(cfgToolsApproval.get(settings)).toMatchObject({ "computer.control": " ALLOW " });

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
}, 15_000);
