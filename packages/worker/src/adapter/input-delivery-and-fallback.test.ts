/** 输入投递校验（input-delivery）与额度预留回退确认（usage-fallback）单测。 */
import { describe, expect, it } from "bun:test";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import type { UiRequestBody, UiResponseBody } from "@omp-bot/protocol";
import { planDelivery } from "./input-delivery.ts";
import type { SessionToolPolicy } from "./session-tools.ts";
import { bindUsageFallbackConfirmer } from "./usage-fallback.ts";

function fakeSession(overrides: Partial<AgentSession> = {}): AgentSession {
  return {
    isStreaming: false,
    isCompacting: false,
    isRetrying: false,
    isAdvisorEnabled: () => false,
    model: { provider: "openai", id: "gpt-5" },
    getQueuedMessages: () => ({ steering: [], followUp: [] }),
    asyncJobManager: { getRunningJobs: () => [], getDeliveryState: () => ({ queued: 0, pendingJobIds: [] }) },
    ...overrides,
  } as unknown as AgentSession;
}

function fakePolicy(mode: "yolo" | "always-ask-cached" = "always-ask-cached"): SessionToolPolicy {
  return { mode } as unknown as SessionToolPolicy;
}

describe("planDelivery 投递契约校验", () => {
  it("桌面端拒绝斜杠命令文本，校验 provider/modelId 成对与权限合法性", () => {
    const session = fakeSession();
    const policy = fakePolicy("always-ask-cached");

    expect(() => planDelivery({ message: "  /goal 测试" }, session, policy, {}, true, false, false))
      .toThrow("请从主输入框执行快捷操作");
    // 非桌面模式允许以 / 开头文本
    expect(planDelivery({ message: "/help" }, session, policy, {}, false, false, false))
      .toEqual({ wantsModel: false, queued: false, permission: "yolo" });

    expect(() => planDelivery({ message: "hi", provider: "openai" }, session, policy, {}, true, false, false))
      .toThrow("必须同时指定模型和提供商");
    expect(() => planDelivery({ message: "hi", modelId: "gpt-5" }, session, policy, {}, true, false, false))
      .toThrow("必须同时指定模型和提供商");
    expect(() => planDelivery({ message: "hi", permission: "invalid" as never }, session, policy, {}, true, false, false))
      .toThrow("无效的工具权限");
    // 桌面默认沿用当前 toolPolicy.mode
    expect(planDelivery({ message: "hi" }, session, policy, {}, true, false, false))
      .toEqual({ wantsModel: false, queued: false, permission: "always-ask-cached" });
  });

  it("改发模式禁止插话和新附件，并检查空闲边界", () => {
    const session = fakeSession();
    const policy = fakePolicy("yolo");

    expect(() => planDelivery({ message: "改发", editTarget: "e1", streamingBehavior: "steer" } as never, session, policy, {}, true, false, false))
      .toThrow("改发不能用于插话、排队或附加新文件");
    expect(() => planDelivery({
      message: "改发", editTarget: "e1",
      attachments: [{ kind: "file", path: "a.txt", name: "a.txt", mimeType: "text/plain" }] as never,
    }, session, policy, {}, true, false, false)).toThrow("改发不能用于插话、排队或附加新文件");
    expect(() => planDelivery({ message: "改发", editImageOffsets: [0] } as never, session, policy, {}, true, false, false))
      .toThrow("只有改发可调整原图片位置");
    expect(() => planDelivery({ message: "改发", editTarget: "e1", imagePositions: [] }, session, policy, {}, true, false, false))
      .toThrow("改发不能用于插话、排队或附加新文件");
    expect(() => planDelivery({ message: "改发", editTarget: "e1" }, session, policy, {}, true, true, false))
      .toThrow();
    expect(planDelivery({ message: "改发正文", editTarget: "e1" }, session, policy, {}, true, false, false))
      .toEqual({ wantsModel: false, queued: false, permission: "yolo" });
  });

  it("运行中必须显式指定插话/排队，且禁止顺带切换模型、思考等级、速度或权限", () => {
    const session = fakeSession({ isStreaming: true });
    const policy = fakePolicy("always-ask-cached");
    const requested = { thinkingLevel: "medium" as const, modelSpeed: "std" as const };

    expect(() => planDelivery({ message: "补充" }, session, policy, requested, true, true, false))
      .toThrow("会话正在运行，请选择插话或排队");

    // 同配置插话放行
    expect(planDelivery({
      message: "补充", provider: "openai", modelId: "gpt-5",
      thinkingLevel: "medium", modelSpeed: "std", permission: "always-ask-cached", streamingBehavior: "steer",
    }, session, policy, requested, true, true, false)).toEqual({
      wantsModel: true, queued: true, permission: "always-ask-cached",
    });

    // 任一维度变更必须拦截
    expect(() => planDelivery({ message: "切模", provider: "anthropic", modelId: "claude", streamingBehavior: "steer" }, session, policy, requested, true, true, false))
      .toThrow("请在当前轮结束后切换模型、思考等级、响应速度或工具权限");
    expect(() => planDelivery({ message: "切档", thinkingLevel: "high", streamingBehavior: "followUp" }, session, policy, requested, true, true, false))
      .toThrow("请在当前轮结束后切换模型、思考等级、响应速度或工具权限");
    expect(() => planDelivery({ message: "切速", modelSpeed: "fast", streamingBehavior: "steer" }, session, policy, requested, true, true, false))
      .toThrow("请在当前轮结束后切换模型、思考等级、响应速度或工具权限");
    expect(() => planDelivery({ message: "切权", permission: "yolo", streamingBehavior: "steer" }, session, policy, requested, true, true, false))
      .toThrow("请在当前轮结束后切换模型、思考等级、响应速度或工具权限");
  });
});

describe("bindUsageFallbackConfirmer 额度预留回退确认", () => {
  it("脱敏模型名并按用户选择分别处理切换、保持、停止与取消/中止", async () => {
    type Confirmer = Parameters<AgentSession["setUsageFallbackConfirmer"]>[0];
    let registered: Confirmer | undefined;
    const session = {
      setUsageFallbackConfirmer(fn: Confirmer) { registered = fn; },
    } as unknown as AgentSession;

    const requests: UiRequestBody[] = [];
    const responses: UiResponseBody[] = [
      { cancelled: false, value: "本轮切换到备用模型继续" },
      { cancelled: false, value: "保持原模型继续" },
      { cancelled: false, value: "停止本轮" },
      { cancelled: true },
    ];
    let stopCount = 0;

    bindUsageFallbackConfirmer(
      session,
      async req => {
        requests.push(req);
        return responses.shift()!;
      },
      text => text.replace("secret-tenant", "[REDACTED]"),
      () => { stopCount++; },
    );

    expect(registered).toBeDefined();
    const confirm = registered!;
    const liveSignal = new AbortController().signal;

    // 1) 切换备用模型（带百分比）
    expect(await confirm({ from: "secret-tenant/pro", to: "backup/flash", remainingPercent: 4.6 } as never, liveSignal)).toBe(true);
    expect(requests[0]?.meta?.usageFallback).toEqual({
      reason: "当前账号剩余可用额度约 5%，已触及预留阈值",
      currentModel: "[REDACTED]/pro",
      fallbackModel: "backup/flash",
    });

    // 2) 保持原模型（无百分比）
    expect(await confirm({ from: "a", to: "b" } as never, liveSignal)).toBe(false);
    expect(requests[1]?.meta?.usageFallback?.reason).toBe("当前账号用量已触及预留阈值");

    // 3) 停止本轮：触发 onStop 并返回 false
    expect(await confirm({ from: "a", to: "b", remainingPercent: -3 } as never, liveSignal)).toBe(false);
    expect(requests[2]?.meta?.usageFallback?.reason).toContain("0%");
    expect(stopCount).toBe(1);

    // 4) 取消返回 false，不触发 stop
    expect(await confirm({ from: "a", to: "b" } as never, liveSignal)).toBe(false);
    expect(stopCount).toBe(1);

    // 5) 信号已中止：直接返回 false 且不发送 UI 请求
    const ac = new AbortController();
    ac.abort();
    expect(await confirm({ from: "a", to: "b" } as never, ac.signal)).toBe(false);
    expect(requests).toHaveLength(4);
  });
});
