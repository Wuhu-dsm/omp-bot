/** 验证 host-core 活会话无损分支的纪元校验、能力位校验与运行中非阻塞派发。 */
import { describe, expect, test } from "bun:test";
import { CLONE_BRANCH_CAPABILITY } from "@omp-bot/protocol";
import { createInitialTabSlot } from "../pool-guards.ts";
import { executeCloneBranch } from "../pool-queries.ts";
import { HostError } from "../types.ts";

describe("executeCloneBranch 控制面校验", () => {
  test("缺失 session.clone_branch 能力位时返回 VERSION_MISMATCH", async () => {
    const slot = createInitialTabSlot("tab-1", process.cwd(), "/tmp/a.jsonl");
    slot.status = "ready";
    slot.runtimeEpoch = 3;
    slot.worker = {
      client: {
        helloAck: { capabilities: [] },
        call: async () => { throw new Error("should not call"); },
      },
    } as never;

    await expect(
      executeCloneBranch(slot, 3, { anchorId: "u1", title: "分支 · 测试" }),
    ).rejects.toMatchObject({ code: "VERSION_MISMATCH" } satisfies Partial<HostError>);
  });

  test("纪元不匹配或进程未就绪时拒绝克隆并返回 TAB_NOT_FOUND", async () => {
    const slot = createInitialTabSlot("tab-2", process.cwd(), "/tmp/b.jsonl");
    slot.status = "ready";
    slot.runtimeEpoch = 5;
    slot.worker = {
      client: { helloAck: { capabilities: [CLONE_BRANCH_CAPABILITY] }, call: async () => ({}) },
    } as never;

    await expect(
      executeCloneBranch(slot, 4, { anchorId: "u1", title: "分支 · 测试" }),
    ).rejects.toMatchObject({ code: "TAB_NOT_FOUND" } satisfies Partial<HostError>);
  });

  test("会话流式运行期间仍可直接下发 session.clone_branch 并返回独立分支路径", async () => {
    const slot = createInitialTabSlot("tab-3", process.cwd(), "/tmp/live.jsonl");
    slot.status = "ready";
    slot.isStreaming = true;
    slot.runtimeEpoch = 2;
    const calls: Array<{ method: string; params: Record<string, unknown> | undefined }> = [];
    slot.worker = {
      client: {
        helloAck: { capabilities: [CLONE_BRANCH_CAPABILITY] },
        call: async (method: string, params?: Record<string, unknown>) => {
          calls.push({ method, params });
          return { sessionId: "branch-1", sessionPath: "/tmp/branch-1.jsonl", title: "分支 · 活会话" };
        },
      },
    } as never;

    const result = await executeCloneBranch(slot, 2, {
      anchorId: "u1",
      settlementId: "s1",
      title: "分支 · 活会话",
    });

    expect(result).toEqual({
      sessionId: "branch-1",
      sessionPath: "/tmp/branch-1.jsonl",
      title: "分支 · 活会话",
    });
    expect(calls).toEqual([{
      method: "session.clone_branch",
      params: { anchorId: "u1", settlementId: "s1", title: "分支 · 活会话" },
    }]);
    expect(slot.isStreaming).toBe(true);
  });
});
