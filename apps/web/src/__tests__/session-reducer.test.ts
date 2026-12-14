import type { UiEventEnvelope, UnknownOperationLedgerRecord } from "@omp-bot/contracts";
import { describe, expect, it } from "vitest";
import { historyMessages } from "../read-models.js";
import { createSessionView } from "../session-model.js";
import { applyEvents, applySignal, applySnapshot } from "../session-reducer.js";

const base = () => createSessionView({ editorText: "前旧后", toolsExpanded: false, revision: 4 });
const event = (eventCursor: number, payload: UiEventEnvelope["payload"]): UiEventEnvelope => ({
  eventCursor,
  sessionId: "会话",
  emittedAt: "2026-06-01T00:00:00.000Z",
  payload,
});
const unknown: UnknownOperationLedgerRecord = {
  status: "outcome_unknown",
  operationId: "写入身份",
  clientRequestId: "原请求",
  sessionId: "会话",
  leaseEpoch: 2,
  operationKind: { type: "file_write", hasSideEffect: true },
  autoRetryForbidden: true,
  targetSummary: "说明.txt",
  reason: "内核失联",
};

describe("工作台投影只采用确定的新状态", () => {
  it("只拼接续页的同一身份，保留不同轮次的相同正文", () => {
    const item = { messageId: "user:2", role: "user", text: "原句" };
    expect(
      historyMessages([
        { messages: [item], next: "续读" },
        {
          messages: [
            { ...item, text: "结尾" },
            { ...item, messageId: "user:3" },
          ],
          next: null,
        },
      ]),
    ).toEqual([
      { ...item, text: "原句结尾" },
      { ...item, messageId: "user:3" },
    ]);
  });

  it("从同一水位恢复暂停来源和已采纳前缀，忽略水位前旧队列", () => {
    const queue = {
      type: "queue_update" as const,
      steering: ["已采纳", "候选"],
      followUp: ["追问"],
      liveSteered: 1,
    };
    const pause = {
      type: "agent_pause" as const,
      messages: [],
      yielded: true,
      awaiting: true,
      wakeSources: { jobs: ["校验"], agents: [], queued: true },
    };
    const snapshot = applySnapshot(base(), {
      sessionId: "会话",
      latestCursor: 6,
      isolationState: "normal",
      pendingUiRequests: [],
      pendingOutcomeUnknown: [],
      running: false,
      worker: {
        state: "hot",
        lockReleased: false,
        exitConfirmed: false,
        isolationState: "normal",
        pinReasons: ["queued_input"],
      },
      queue,
      pause,
    });
    const next = applyEvents(snapshot, [
      event(6, { type: "session_event", event: { ...queue, liveSteered: 0 } }),
    ]).view;
    expect(next.queue).toEqual(queue);
    expect(next.pause?.wakeSources).toEqual(pause.wakeSources);
    expect(
      applyEvents(next, [event(7, { type: "session_event", event: { type: "agent_start" } })]).view
        .pause,
    ).toBeUndefined();
  });

  it("模拟粘贴替换当前选区，迟到镜像不能覆盖本地编辑", () => {
    const updated = applySignal(
      base(),
      { type: "pasteToEditor", text: "新", revision: 5 },
      1,
      [1, 2],
    );
    const late = applySignal(
      updated,
      { type: "setEditorText", text: "将覆盖用户编辑", revision: 4 },
      2,
    );
    const expanded = applySignal(late, { type: "setToolsExpanded", expanded: true }, 3);
    expect(expanded.mirror).toEqual({ editorText: "前新后", toolsExpanded: true, revision: 6 });
  });

  it("新的模型回合与旧终态不抹除未知，只有账本真实更新才移除", () => {
    const recorded = applyEvents(base(), [
      event(1, { type: "operation_ledger", record: unknown }),
      event(2, { type: "session_event", event: { type: "agent_start" } }),
      event(3, { type: "session_event", event: { type: "agent_end" } }),
    ]).view;
    expect([...recorded.unknown.values()]).toEqual([unknown]);
    expect(recorded.mirror.editorText).toBe("前旧后");
    const confirmed = applyEvents(recorded, [
      event(4, { type: "operation_ledger", record: { ...unknown, status: "completed" } }),
    ]).view;
    expect(confirmed.unknown.has(unknown.operationId)).toBe(false);
  });

  it("热用量携带已知明细，未知缓存数不会补零", () => {
    const usage = { contextTokens: 5, contextLimit: 10, totalTokens: 15, totalCostUsd: 0.25 };
    const { view } = applyEvents(base(), [
      event(1, {
        type: "session_event",
        event: {
          type: "agent_end",
          sessionUsage: usage,
          telemetry: { input: 14, output: 1, cacheRead: null, advisorCostUsd: 0.03 },
        },
      }),
    ]);
    expect(view.usage).toEqual({ ...usage, input: 14, output: 1, advisorCostUsd: 0.03 });
  });
});
