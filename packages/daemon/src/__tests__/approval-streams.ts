/** 两个独立的事件订阅均应看到同一原生审批产生、被一次答复消费和关闭。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { UiEventEnvelope } from "@omp-bot/contracts";
import type { ControlPlane } from "../control.js";

async function* events(response: Response) {
  assert.equal(response.status, 200);
  assert(response.body);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error("审批结束前事件流断开");
      text += decoder.decode(chunk.value, { stream: true });
      for (let split = text.indexOf("\n\n"); split !== -1; split = text.indexOf("\n\n")) {
        const line = text
          .slice(0, split)
          .split("\n")
          .find((line) => line.startsWith("data: "));
        assert(line);
        text = text.slice(split + 2);
        const envelope: UiEventEnvelope = JSON.parse(line.slice(6));
        yield envelope.payload;
      }
    }
  } finally {
    await reader.cancel();
  }
}

/** 单次审批不能要求第二个窗口重连后才发现请求已失效。 */
export async function approveOnce(plane: ControlPlane, sessionId: string) {
  const { origin, token, close } = await plane.listen();
  const headers = {
    Origin: origin,
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
  const signal = AbortSignal.timeout(12000);
  const url = `${origin}/events?sessionId=${sessionId}&cursor=${plane.snapshot(sessionId).latestCursor}`;
  const post = (command: object) =>
    fetch(`${origin}/commands`, {
      method: "POST",
      headers,
      signal,
      body: JSON.stringify({ sessionId, clientRequestId: randomUUID(), command }),
    });
  try {
    const streams = await Promise.all([
      fetch(url, { headers, signal }),
      fetch(url, { headers, signal }),
    ]);
    const start = await post({ type: "send_prompt", text: "读取隔离样本" });
    assert.equal(start.status, 200, await start.text());
    const ids = await Promise.all(
      streams.map(async (stream, index) => {
        let pending: string | undefined;
        let closed = false;
        for await (const payload of events(stream)) {
          if (payload.type === "ui_request") {
            const { requestId, leaseEpoch, workerInstanceId, primitive } = payload.request;
            assert.equal(primitive, "approve");
            pending = requestId;
            if (index === 0) {
              const command = {
                type: "respond_ui",
                requestId,
                response: {
                  requestId,
                  sessionId,
                  leaseEpoch,
                  workerInstanceId,
                  primitive,
                  result: { kind: "submit", answer: "once" },
                },
              };
              const result = await post(command);
              assert.equal(result.status, 200, await result.text());
              assert.equal((await post(command)).ok, false);
            }
          } else if (payload.type === "ui_cancel") {
            assert.equal(payload.cancel.requestId, pending);
            assert.equal(payload.cancel.reason, "已答复");
            closed = true;
          } else if (
            payload.type === "operation_ledger" &&
            payload.record.status !== "dispatched"
          ) {
            assert.equal(payload.record.status, "completed");
            assert.ok(pending && closed, "真实回合未完成审批或待答清理");
            return pending;
          }
        }
        throw new Error("缺少回合终态");
      }),
    );
    assert.equal(ids[0], ids[1]);
    assert.equal(plane.snapshot(sessionId).pendingUiRequests.length, 0);
  } finally {
    await close();
  }
}
