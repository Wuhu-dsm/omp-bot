import {
  type DesktopRequest,
  type DesktopResult,
  type HostResult,
  reconcileLateOutcome,
  validateOperationLedgerRecord,
  validateOperationOutcome,
} from "@omp-bot/contracts";
import { type BrowserWindow, dialog } from "electron";
import { DESKTOP_ERROR, DesktopError } from "../transport/protocol.js";
import type { ControlConnection, ControlHost } from "./control-host.js";

type Review = Extract<DesktopRequest, { type: "review" }>;
type Candidate = HostResult<{ type: "candidate"; sessionId: string; operationId: string }>;

/** 只由原生窗口产生目录授权和对账选择。 */
export class NativeRequests {
  readonly #host: Pick<ControlHost, "connection">;
  readonly #window: BrowserWindow;
  #dialogOpen = false;

  constructor(host: Pick<ControlHost, "connection">, window: BrowserWindow) {
    this.#host = host;
    this.#window = window;
  }

  /** 普通请求交给控制面，仅目录选择和核对由宿主自身执行。 */
  async run(
    request: DesktopRequest,
    current: () => boolean,
  ): Promise<DesktopResult<DesktopRequest>> {
    const connection = this.#host.connection;
    if (!connection) throw new DesktopError(DESKTOP_ERROR.disconnected);
    if (request.type !== "pick" && request.type !== "review") return connection.request(request);
    if (this.#dialogOpen) throw new DesktopError(DESKTOP_ERROR.nativeBusy);
    const confirmedForCurrent = () => this.#host.connection === connection && current();
    this.#dialogOpen = true;
    try {
      return request.type === "pick"
        ? await this.#pick(connection, confirmedForCurrent)
        : await this.#review(connection, request, confirmedForCurrent);
    } finally {
      this.#dialogOpen = false;
    }
  }

  async #pick(
    connection: ControlConnection,
    current: () => boolean,
  ): Promise<DesktopResult<{ type: "pick" }>> {
    const { canceled, filePaths } = await dialog.showOpenDialog(this.#window, {
      title: "选择项目目录",
      buttonLabel: "使用此目录",
      properties: ["openDirectory", "dontAddToRecent"],
    });
    const [cwd] = filePaths;
    if (canceled || cwd === undefined || !current()) return null;
    return connection.request({ type: "authorize", cwd });
  }

  async #review(
    connection: ControlConnection,
    request: Review,
    current: () => boolean,
  ): Promise<DesktopResult<Review>> {
    const before = await readCandidate(connection, request);
    if (!current()) return "cancelled";
    const buttons = before.late ? ["取消", "保留未知", "采纳真实回执"] : ["取消", "保留未知"];
    const { response } = await dialog.showMessageBox(this.#window, {
      type: "warning",
      title: "核对未知结果",
      message: "这项操作的结果尚未确认",
      detail: candidateDetail(before),
      buttons,
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    const decision =
      response === 1 ? "keep_unknown" : response === 2 && before.late ? "accept_receipt" : null;
    if (!decision || !current()) return "cancelled";

    const after = await readCandidate(connection, request);
    if (!current()) return "cancelled";
    if (!sameCandidate(before, after)) throw new DesktopError(DESKTOP_ERROR.stale);
    await connection.request({ ...request, type: "decide", decision });
    return decision;
  }
}

async function readCandidate(connection: ControlConnection, request: Review): Promise<Candidate> {
  const candidate = await connection.request({ ...request, type: "candidate" });
  const { record, late } = candidate;
  if (
    !validateOperationLedgerRecord(record).ok ||
    record.status !== "outcome_unknown" ||
    record.sessionId !== request.sessionId ||
    record.operationId !== request.operationId ||
    (late && (!validateOperationOutcome(late).ok || !reconcileLateOutcome(record, late).ok))
  ) {
    throw new DesktopError(DESKTOP_ERROR.stale);
  }
  return candidate;
}

function sameCandidate(before: Candidate, after: Candidate): boolean {
  const a = before.record;
  const b = after.record;
  return (
    a.leaseEpoch === b.leaseEpoch &&
    a.clientRequestId === b.clientRequestId &&
    a.operationKind.type === b.operationKind.type &&
    a.targetSummary === b.targetSummary &&
    a.reason === b.reason &&
    before.late?.status === after.late?.status &&
    before.late?.reason === after.late?.reason
  );
}

function candidateDetail({ record, late }: Candidate): string {
  const type = record.operationKind.type;
  const kind = Object.hasOwn(operationLabels, type) ? operationLabels[type] : "会话操作";
  const receipt = late ? receiptLabels[late.status] : "暂无";
  return `操作：${kind}\n目标：${onOneLine(record.targetSummary)}\n原因：${onOneLine(record.reason)}\n迟到回执：${receipt}\n\n请勿自动重试。`;
}

// 以可见编码显示换行和方向控制符，避免目标文本伪造其他字段。
function onOneLine(value: string): string {
  return value.replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (char) => `\\u{${char.codePointAt(0)?.toString(16)}}`,
  );
}

const operationLabels: Record<string, string> = {
  file_write: "文件更改",
  send_prompt: "发送消息",
  steer: "插话",
  follow_up: "排队追问",
  abort: "中止",
  add_schedule: "添加定时任务",
  cancel_schedule: "取消定时任务",
  clear_delivered: "清除已投递任务",
};
const receiptLabels = { completed: "已完成", failed: "失败", cancelled: "已取消" } as const;
