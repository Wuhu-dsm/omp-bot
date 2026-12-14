import type {
  HostRequest,
  HostResult,
  OperationOutcomePayload,
  UnknownOperationLedgerRecord,
} from "@omp-bot/contracts";
import type { BrowserWindow } from "electron";
import { describe, expect, it, vi } from "vitest";
import type { ControlHost } from "../main/control-host.js";
import { NativeRequests } from "../main/native-requests.js";

const { showMessageBox, showOpenDialog } = vi.hoisted(() => ({
  showMessageBox: vi.fn(),
  showOpenDialog: vi.fn(),
}));
vi.mock("electron", () => ({ dialog: { showMessageBox, showOpenDialog } }));

const review = { type: "review", sessionId: "会话", operationId: "操作" } as const;
const record = {
  sessionId: review.sessionId,
  operationId: review.operationId,
  clientRequestId: "请求",
  leaseEpoch: 4,
  operationKind: { type: "file_write", hasSideEffect: true },
  targetSummary: "目录/文件.txt",
  reason: "写者失联",
  status: "outcome_unknown",
  autoRetryForbidden: true,
} satisfies UnknownOperationLedgerRecord;
const late = {
  sessionId: review.sessionId,
  operationId: review.operationId,
  leaseEpoch: record.leaseEpoch,
  status: "completed",
} satisfies OperationOutcomePayload;

type Candidate = HostResult<{ type: "candidate"; sessionId: string; operationId: string }>;
function control(...candidates: Candidate[]) {
  const request = vi.fn(async (value: HostRequest) => {
    if (value.type === "candidate") return candidates.shift();
    if (value.type === "authorize") return { cwd: value.cwd, branch: null, worktrees: [] };
    return null;
  });
  const connection = { request } as NonNullable<ControlHost["connection"]>;
  return { connection, request };
}

function setup(...candidates: Candidate[]) {
  showMessageBox.mockReset();
  showOpenDialog.mockReset();
  const first = control(...candidates);
  const host: { connection: ControlHost["connection"] } = { connection: first.connection };
  const requests = new NativeRequests(host, {} as BrowserWindow);
  return { requests, request: first.request, host };
}

describe("可信原生核对", () => {
  it("采纳只传送经真实弹窗选择的操作身份和决定", async () => {
    const { requests, request } = setup({ record, late }, { record, late });
    showMessageBox.mockResolvedValue({ response: 2 });
    await expect(requests.run(review, () => true)).resolves.toBe("accept_receipt");
    expect(showMessageBox.mock.calls[0]?.[1]).toMatchObject({
      detail: expect.stringContaining(record.targetSummary),
      buttons: ["取消", "保留未知", "采纳真实回执"],
      defaultId: 0,
    });
    expect(request.mock.calls.map(([call]) => call)).toEqual([
      { ...review, type: "candidate" },
      { ...review, type: "candidate" },
      { ...review, type: "decide", decision: "accept_receipt" },
    ]);
  });

  it("拒绝录入弹窗期间已变化的迟到回执", async () => {
    const { requests, request } = setup(
      { record, late },
      { record, late: { ...late, status: "failed" } },
    );
    showMessageBox.mockResolvedValue({ response: 2 });
    await expect(requests.run(review, () => true)).rejects.toThrow("核对证据已变化");
    expect(request.mock.calls.every(([call]) => call.type === "candidate")).toBe(true);
  });

  it("原生取消或旧文档不写入任何裁决", async () => {
    const { requests, request } = setup({ record, late }, { record, late });
    let current = true;
    showMessageBox.mockResolvedValueOnce({ response: 0 }).mockImplementationOnce(async () => {
      current = false;
      return { response: 2 };
    });
    await expect(requests.run(review, () => current)).resolves.toBe("cancelled");
    await expect(requests.run(review, () => current)).resolves.toBe("cancelled");
    expect(request.mock.calls.every(([call]) => call.type === "candidate")).toBe(true);
  });

  it("只授权系统目录选择器返回的目录", async () => {
    const { requests, request } = setup();
    const cwd = "C:/隔离夹具";
    showOpenDialog
      .mockResolvedValueOnce({ canceled: true, filePaths: [cwd] })
      .mockResolvedValueOnce({ canceled: false, filePaths: [cwd] });
    await expect(requests.run({ type: "pick" }, () => true)).resolves.toBeNull();
    await expect(requests.run({ type: "pick" }, () => true)).resolves.toMatchObject({ cwd });
    expect(request.mock.calls).toEqual([[{ type: "authorize", cwd }]]);
  });

  it("断线期间不打开目录选择器，原生选择不能在恢复进程中授权", async () => {
    const { requests, request, host } = setup();
    const cwd = "C:/隔离夹具";
    const selected = Promise.withResolvers<{ canceled: boolean; filePaths: string[] }>();
    showOpenDialog
      .mockReturnValueOnce(selected.promise)
      .mockResolvedValue({ canceled: false, filePaths: [cwd] });
    const pending = requests.run({ type: "pick" }, () => true);
    host.connection = undefined;
    await expect(requests.run({ type: "pick" }, () => true)).rejects.toThrow("控制面已断开");
    await expect(requests.run({ type: "create", cwd }, () => true)).rejects.toThrow("控制面已断开");
    expect(showOpenDialog).toHaveBeenCalledOnce();

    const replacement = control();
    host.connection = replacement.connection;
    selected.resolve({ canceled: false, filePaths: [cwd] });
    await expect(pending).resolves.toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(replacement.request).not.toHaveBeenCalled();
    await expect(requests.run({ type: "pick" }, () => true)).resolves.toMatchObject({ cwd });
    expect(replacement.request.mock.calls).toEqual([[{ type: "authorize", cwd }]]);
  });

  it("恢复后即使账本身份完全相同，旧弹窗也不能提交核对决定", async () => {
    const { requests, request, host } = setup({ record, late });
    const opened = Promise.withResolvers<void>();
    const selected = Promise.withResolvers<{ response: number }>();
    showMessageBox.mockImplementationOnce(() => {
      opened.resolve();
      return selected.promise;
    });
    const pending = requests.run(review, () => true);
    await Promise.race([opened.promise, pending]);

    const replacement = control({ record, late }, { record, late });
    host.connection = replacement.connection;
    selected.resolve({ response: 2 });
    await expect(pending).resolves.toBe("cancelled");
    expect(request.mock.calls).toEqual([[{ ...review, type: "candidate" }]]);
    expect(replacement.request).not.toHaveBeenCalled();

    showMessageBox.mockResolvedValueOnce({ response: 2 });
    await expect(requests.run(review, () => true)).resolves.toBe("accept_receipt");
    expect(replacement.request.mock.calls).toEqual([
      [{ ...review, type: "candidate" }],
      [{ ...review, type: "candidate" }],
      [{ ...review, type: "decide", decision: "accept_receipt" }],
    ]);
  });
});
