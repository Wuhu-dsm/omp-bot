import type { WorkbenchUsage } from "@omp-bot/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { describeStatus } from "./status-description.js";
import { Transcript } from "./Transcript.js";
import { cacheRatio, contextRatio, contextTone, costLabel } from "./usage.js";

const usage: WorkbenchUsage = {
  contextLimit: 10_000,
  contextTokens: 0,
  totalTokens: 0,
  totalCostUsd: 0,
};

describe("真实状态文案", () => {
  it("唤醒任务、子代理和消息来源可分别核对，暂停不冒充人审或终态", () => {
    const paused = describeStatus({
      type: "agent_pause",
      yielded: true,
      awaiting: false,
      messages: [],
      wakeSources: { jobs: ["后台任务甲"], agents: ["子代理乙"], queued: true },
    });
    expect(paused.label).toContain("运行未结束");
    expect(paused.text).toContain("已让出模型轮次");
    expect(paused.text).toContain("不只等待外部唤醒");
    expect(paused.text).toContain("可唤醒的后台任务：后台任务甲");
    expect(paused.text).toContain("可唤醒的子代理：子代理乙");
    expect(paused.text).toContain("已有待投递的唤醒消息");
    expect(
      describeStatus({ type: "agent_pause", yielded: false, awaiting: true, messages: [] }).text,
    ).toContain("唤醒来源未上报");
  });

  it("切换到后备不等价于后备已成功", () => {
    const switched = describeStatus({
      type: "retry_fallback_applied",
      from: "模型甲",
      to: "模型乙",
      role: "main",
    });
    const confirmed = describeStatus({
      type: "retry_fallback_succeeded",
      model: "模型乙",
      role: "main",
    });
    expect(switched).toMatchObject({ tone: "warning", label: "已切换到后备模型" });
    expect(switched.text).toContain("尚未收到后备模型成功回执");
    expect(confirmed).toMatchObject({ tone: "success", label: "后备模型运行成功" });
  });

  it("水位恢复后没有新事件，时间线仍可展开完整队列并保留真实已采纳前缀", () => {
    const page = renderToStaticMarkup(
      <Transcript
        events={[]}
        history={[]}
        toolsExpanded={false}
        sessionId="只有当前会话"
        queue={{
          type: "queue_update",
          steering: ["插话预览"],
          followUp: ["追问预览"],
          liveSteered: 5,
          steeringTruncated: true,
          payloadRef: {
            channel: "queue_payload",
            artifactId: "工件甲",
            byteLength: 100,
            previewText: "",
            sha256: "a".repeat(64),
            truncated: true,
          },
        }}
      />,
    );
    expect(page).toContain("完整队列");
    expect(page).toContain("已采纳 5 条插话 · 不可取消");
    expect(page).toContain("另有 4 条已采纳插话未在预览中显示");
    expect(page).toContain('data-accepted="true"');
    expect(page).not.toContain("插话 1 · 追问 1");
  });
});

describe("上下文与缓存仪表", () => {
  it.each([
    [6999, "normal"],
    [7000, "warning"],
    [8499, "warning"],
    [8500, "danger"],
    [10_500, "danger"],
  ])("占用 %d 按未舍入的值选择 %s", (contextTokens, tone) => {
    expect(contextTone(contextRatio({ ...usage, contextTokens }))).toBe(tone);
  });

  it("不把缺失窗口、缓存或美元消费冒充真实的零", () => {
    expect(contextTone(contextRatio({ ...usage, contextLimit: 0 }))).toBe("unknown");
    expect(cacheRatio({ ...usage, input: 50, cacheRead: 25 })).toBeUndefined();
    expect(cacheRatio({ ...usage, input: 50, cacheRead: 25, cacheWrite: 25 })).toBe(0.25);
    expect(cacheRatio({ ...usage, input: 25, cacheRead: 0, cacheWrite: 0 })).toBe(0);
    expect(costLabel()).toBe("未上报");
    expect(costLabel(0)).toBe("$0.00");
  });
});
