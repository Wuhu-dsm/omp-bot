import {
  type ExtensionUIRequest,
  type ExtensionUIResponse,
  type ExtensionUIResponseContext,
  validateExtensionUIResponse,
  type WorkerToDaemonFrame,
} from "@omp-bot/contracts";

interface PendingLease {
  /** 当前或刚退出的原租约纪元。 */
  readonly epoch: number;
  /** 原租约的进程实例。 */
  readonly instance: string;
  /** 退出后不再接受此纪元的任何交互帧。 */
  retired: boolean;
  /** 区分撤销和答复，以容纳答复发出时已在管道中的撤销。 */
  readonly requests: Map<string, ExtensionUIRequest | "answered" | "cancelled">;
}

/** 控制面当前租约的待答交互登记；检查与单次消费均同步。 */
export class PendingUi {
  readonly #leases = new Map<string, PendingLease>();

  /** 登记原请求或撤销；旧租约、重复标识和无原请求的撤销均拒绝。 */
  accept(frame: WorkerToDaemonFrame): boolean {
    if (frame.type !== "extension_ui_request" && frame.type !== "extension_ui_cancel") return false;
    const entry = frame.type === "extension_ui_request" ? frame.request : frame.cancel;
    const { sessionId, leaseEpoch, workerInstanceId } = frame;
    if (
      entry.sessionId !== sessionId ||
      entry.leaseEpoch !== leaseEpoch ||
      entry.workerInstanceId !== workerInstanceId
    ) {
      throw new Error("交互身份与上行租约不符");
    }
    let lease = this.#leases.get(sessionId);
    if (
      lease &&
      !lease.retired &&
      (lease.epoch !== leaseEpoch || lease.instance !== workerInstanceId)
    ) {
      throw new Error("交互不属于当前租约");
    }
    if (!lease || lease.retired) {
      if (
        frame.type !== "extension_ui_request" ||
        (lease && (leaseEpoch <= lease.epoch || workerInstanceId === lease.instance))
      ) {
        throw new Error("交互租约已退出或不存在");
      }
      lease = {
        epoch: leaseEpoch,
        instance: workerInstanceId,
        retired: false,
        requests: new Map(),
      };
      this.#leases.set(sessionId, lease);
    }
    if (frame.type === "extension_ui_request") {
      if (lease.requests.has(entry.requestId)) throw new Error("交互请求标识已使用");
      lease.requests.set(entry.requestId, frame.request);
    } else {
      const state = lease.requests.get(entry.requestId);
      if (!state || state === "cancelled") throw new Error("没有可撤销的待答交互");
      lease.requests.set(entry.requestId, "cancelled");
      if (state === "answered") return false;
    }
    return true;
  }

  /** 退役已失联租约，丢弃全部待答和消费记录。 */
  reset(id: string): void {
    const lease = this.#leases.get(id);
    if (!lease) return;
    lease.retired = true;
    lease.requests.clear();
  }

  /** 同步取样当前会话的全部活跃待答。 */
  list(id: string): ExtensionUIRequest[] {
    const pending: ExtensionUIRequest[] = [];
    const lease = this.#leases.get(id);
    if (!lease) return pending;
    for (const request of lease.requests.values())
      if (typeof request !== "string") pending.push(request);
    return pending;
  }

  /** 固定指定请求的核验依据，可在同步消费后传给下行校验器。 */
  context(id: string, requestId: string): ExtensionUIResponseContext {
    const request = this.#leases.get(id)?.requests.get(requestId);
    const consumedRequestIds = new Set(typeof request === "string" ? [requestId] : undefined);
    return typeof request === "object"
      ? { activeUiRequest: request, consumedRequestIds }
      : { consumedRequestIds };
  }

  /** 按实时原请求与完整租约单次消费，拒绝未开放的审批范围。 */
  consume(id: string, response: ExtensionUIResponse): void {
    const lease = this.#leases.get(id);
    const context = this.context(id, response.requestId);
    const checked = validateExtensionUIResponse(
      context.activeUiRequest,
      response,
      context.consumedRequestIds,
    );
    if (!lease || !checked.ok) {
      throw Object.assign(new Error("交互响应与当前待答请求或审批范围不符"), {
        code: "lease_conflict",
      });
    }
    lease.requests.set(response.requestId, "answered");
  }
}
