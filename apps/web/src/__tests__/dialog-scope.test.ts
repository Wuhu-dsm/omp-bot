import type { ExtensionUIRequest, RendererSafeUiResponse } from "@omp-bot/contracts";
import { describe, expect, it } from "vitest";
import { checkDialogResponse } from "../dialog-scope.js";

const identity = {
  sessionId: "原会话",
  leaseEpoch: 3,
  workerInstanceId: "当时内核",
  requestId: "原表单",
};
const form: ExtensionUIRequest = {
  ...identity,
  primitive: "formDialog",
  html: "<form></form>",
  timeoutMs: 100,
};
const timeout: RendererSafeUiResponse = {
  ...identity,
  primitive: "formDialog",
  result: { kind: "submit", data: { 选项: "保留" }, timedOut: true },
};

describe("切换会话后的请求授权", () => {
  it("只允许已经展示的带计时表单按超时语义提交", () => {
    expect(() => checkDialogResponse(form, timeout, "其他会话", true)).not.toThrow();
    expect(() => checkDialogResponse(form, timeout, "其他会话", false)).toThrow("不能答复其他会话");
    expect(() =>
      checkDialogResponse(
        form,
        { ...timeout, result: { kind: "submit", data: { 选项: "保留" } } },
        "其他会话",
        true,
      ),
    ).toThrow("不能答复其他会话");
    expect(() =>
      checkDialogResponse(
        { ...identity, primitive: "formDialog", html: "" },
        timeout,
        "其他会话",
        true,
      ),
    ).toThrow("不能答复其他会话");
  });

  it("同请求号的旧租约提交和已撤销请求都不能被接纳", () => {
    expect(() =>
      checkDialogResponse({ ...form, leaseEpoch: 4 }, timeout, identity.sessionId, true),
    ).toThrow("请求已撤销或失效");
    expect(() => checkDialogResponse(undefined, timeout, identity.sessionId, true)).toThrow(
      "请求已撤销或失效",
    );
  });
});
