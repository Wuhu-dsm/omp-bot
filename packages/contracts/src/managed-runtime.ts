/** 受管进程专用协议。初始化和定时修改不属于渲染端可请求的会话命令。 */
import { validateWireFrameBudget } from "./artifacts.js";
import type { ExtensionUIResponseContext } from "./extension-ui.js";
import {
  type DaemonToWorkerFrame,
  type SessionLeaseHeader,
  validateDaemonToWorkerFrame,
  validateLeaseHeader,
  validateWorkerToDaemonFrame,
  type WorkerToDaemonFrame,
} from "./lease.js";
import { isOperationIdentity, type OperationIdentity } from "./outcomes.js";
import {
  fail,
  hasOnlyKeys,
  isNonEmptyString,
  isPositiveInt,
  isRecord,
  ok,
  type ValidationResult,
} from "./validators.js";

/** 受管会话模型的结构化身份，显式区分原始模型 ID 与固定上游路由。 */
export interface ManagedModelIdentity {
  /** 模型所属供应商标识。 */
  readonly provider: string;
  /** 目录中的原始模型 ID，不含额外拼接的固定上游路由。 */
  readonly id: string;
  /** 聚合器固定上游路由；普通模型或未固定路由时为空。 */
  readonly upstream: string | null;
}

/** 将结构化模型身份格式化为与原生日志一致的规范标识字符串。 */
export function formatManagedModelId(identity: ManagedModelIdentity): string {
  return identity.upstream
    ? `${identity.provider}/${identity.id}@${identity.upstream}`
    : `${identity.provider}/${identity.id}`;
}

/** 校验结构化模型身份，禁止空白控制字符与空字段。 */
export function isManagedModelIdentity(value: unknown): value is ManagedModelIdentity {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, "provider", "id", "upstream") &&
    isNonEmptyString(value.provider) &&
    !/[/\s\p{Cc}]/u.test(value.provider) &&
    isNonEmptyString(value.id) &&
    !/[\p{Cc}]/u.test(value.id) &&
    (value.upstream === null ||
      (isNonEmptyString(value.upstream) && !/[\s\p{Cc}:@]/u.test(value.upstream)))
  );
}

/** 宿主绑定的会话位置；物理路径由受管进程在写入前复核。 */
export interface ManagedSession {
  /** GUI 会话身份。 */
  readonly sessionId: string;
  /** 规范化工作目录。 */
  readonly cwd: string;
  /** 共用的个人配置根。 */
  readonly agentDir: string;
  /** 工作台独立会话根。 */
  readonly guiRoot: string;
  /** 当前会话的私有工件目录。 */
  readonly artifactDir: string;
  /** 恢复文件；仅新建时为空。 */
  readonly sessionFile: string | null;
  /** 恢复时须匹配的模型标识。 */
  readonly modelId: string | null;
  /** 恢复时须匹配的结构化模型身份；旧数据或尚未就绪时为空。 */
  readonly modelIdentity?: ManagedModelIdentity | null;
}

/** 定时定义的用户修改与投递成功后的内部清理具有不同的操作身份。 */
export type ScheduleMutation =
  | {
      /** 新增一次性提醒。 */
      readonly type: "add_schedule";
      /** 到期发送的提示。 */
      readonly text: string;
      /** 到期时间戳，单位为毫秒。 */
      readonly dueAt: number;
    }
  | {
      /** 删除待发定义或清理已确认投递的定义。 */
      readonly type: "cancel_schedule" | "clear_delivered";
      /** 原生会话内的十进制编号。 */
      readonly scheduledPromptId: string;
    };

/** 一次实际写入单独记账，不复用用户消息的入队回执。 */
export interface FileIntent {
  /** 请求控制面登记后方可落笔。 */
  readonly type: "file_intent";
  /** 本次写入的独立操作标识。 */
  readonly writeId: string;
  /** 原生已投递用户节点。 */
  readonly turnId: string;
  /** 已授权的工具调用标识。 */
  readonly callId: string;
  /** 执行器绑定的作者。 */
  readonly actor: "main" | `task:${string}`;
  /** 规范化的项目相对路径。 */
  readonly path: string;
}

const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

/** 除原有协议外，只有可信控制面可以绑定会话或修改定时定义。 */
export type ManagedDown =
  | DaemonToWorkerFrame
  | (SessionLeaseHeader & {
      /** 仅允许从控制面下发。 */
      readonly direction: "daemon_to_worker";
    } & (
        | {
            /** 持久化写者身份后才允许发送的首帧。 */
            readonly type: "initialize";
            /** 与本次租约一一绑定的工作目录和会话。 */
            readonly session: ManagedSession;
          }
        | {
            /** 对同租约同一已登记操作的一次许可。 */
            readonly type: "file_permit";
            /** 真实文件写入的操作标识。 */
            readonly writeId: string;
          }
        | (OperationIdentity & {
            /** 已持久化意图的定义修改。 */
            readonly type: "schedule_mutation";
            /** 交由原生调度存储执行的操作。 */
            readonly command: ScheduleMutation;
          })
      ));

/** 受管运行时的启动回执与只读索引失效通知。 */
export type ManagedUp =
  | WorkerToDaemonFrame
  | (SessionLeaseHeader & {
      /** 仅允许从受管进程上报。 */
      readonly direction: "worker_to_daemon";
    } & (
        | FileIntent
        | {
            /** 已通过兼容性检查且持有匹配的会话。 */
            readonly type: "ready";
            /** 实际持久化的会话文件。 */
            readonly sessionFile: string;
            /** 本次恢复的模型标识。 */
            readonly modelId: string | null;
            /** 本次恢复的结构化模型身份，区分原始 ID 与固定上游路由。 */
            readonly modelIdentity?: ManagedModelIdentity | null;
          }
        | {
            /** 快照已写入，控制面应重新读取。 */
            readonly type: "schedules_changed";
          }
        | {
            /** 不得继续派发本租约的操作。 */
            readonly type: "startup_failed";
            /** 不泄露本机路径或配置内容的阻断原因。 */
            readonly code: "incompatible_session_readonly" | "session_readonly_quarantined";
          }
      ));

const headerKeys = ["type", "sessionId", "leaseEpoch", "workerInstanceId", "direction", "seq"];

/** 只接纳原生调度器可以无损表示的编号和时间。 */
export function isScheduleMutation(value: unknown): value is ScheduleMutation {
  if (!isRecord(value)) return false;
  if (value.type === "add_schedule") {
    return (
      hasOnlyKeys(value, "type", "text", "dueAt") &&
      isNonEmptyString(value.text) &&
      isPositiveInt(value.dueAt) &&
      value.dueAt <= 8_640_000_000_000_000
    );
  }
  return (
    (value.type === "cancel_schedule" || value.type === "clear_delivered") &&
    hasOnlyKeys(value, "type", "scheduledPromptId") &&
    typeof value.scheduledPromptId === "string" &&
    /^[1-9]\d*$/.test(value.scheduledPromptId) &&
    isPositiveInt(Number(value.scheduledPromptId))
  );
}

function validModelPair(modelId: unknown, modelIdentity: unknown): boolean {
  if (modelId !== null && !isNonEmptyString(modelId)) return false;
  if (modelIdentity === undefined || modelIdentity === null) return true;
  return (
    modelId !== null &&
    isManagedModelIdentity(modelIdentity) &&
    formatManagedModelId(modelIdentity) === modelId
  );
}

function validSession(value: unknown, sessionId: string): boolean {
  return (
    isRecord(value) &&
    value.sessionId === sessionId &&
    hasOnlyKeys(
      value,
      "sessionId",
      "cwd",
      "agentDir",
      "guiRoot",
      "artifactDir",
      "sessionFile",
      "modelId",
      "modelIdentity",
    ) &&
    [value.cwd, value.agentDir, value.guiRoot, value.artifactDir].every(isNonEmptyString) &&
    (value.sessionFile === null || isNonEmptyString(value.sessionFile)) &&
    validModelPair(value.modelId, value.modelIdentity)
  );
}

/** 原有命令仍由原校验器核验审批上下文，不从扩展入口绕过。 */
export function validateManagedDown(
  value: unknown,
  context?: ExtensionUIResponseContext,
): ValidationResult<ManagedDown> {
  if (
    !isRecord(value) ||
    (value.type !== "initialize" &&
      value.type !== "schedule_mutation" &&
      value.type !== "file_permit")
  ) {
    return validateDaemonToWorkerFrame(value, context);
  }
  const header = validateLeaseHeader(value);
  if (!header.ok) return header;
  const valid =
    value.type === "initialize"
      ? value.seq === 0 &&
        hasOnlyKeys(value, ...headerKeys, "session") &&
        validSession(value.session, header.value.sessionId)
      : value.type === "file_permit"
        ? hasOnlyKeys(value, ...headerKeys, "writeId") &&
          isPositiveInt(value.seq) &&
          typeof value.writeId === "string" &&
          uuid.test(value.writeId)
        : isOperationIdentity(value) &&
          value.operationKind.hasSideEffect &&
          isScheduleMutation(value.command) &&
          value.operationKind.type === value.command.type &&
          hasOnlyKeys(
            value,
            ...headerKeys,
            "operationId",
            "clientRequestId",
            "targetSummary",
            "operationKind",
            "command",
          );
  if (!valid || value.direction !== "daemon_to_worker")
    return fail("invalid_payload", "受管下行帧不合法");
  const budget = validateWireFrameBudget(value);
  return budget.ok ? ok(value as unknown as ManagedDown) : budget;
}

/** 校验绑定与索引通知帧，业务回执继续使用原租约契约。 */
export function validateManagedUp(value: unknown): ValidationResult<ManagedUp> {
  if (!isRecord(value)) return fail("invalid_payload", "受管上行帧不合法");
  let valid: boolean;
  switch (value.type) {
    case "file_intent":
      valid =
        hasOnlyKeys(value, ...headerKeys, "writeId", "turnId", "callId", "actor", "path") &&
        isPositiveInt(value.seq) &&
        typeof value.writeId === "string" &&
        uuid.test(value.writeId) &&
        isNonEmptyString(value.turnId) &&
        value.turnId.length <= 256 &&
        isNonEmptyString(value.callId) &&
        value.callId.length <= 256 &&
        (value.actor === "main" ||
          (typeof value.actor === "string" &&
            value.actor.startsWith("task:") &&
            uuid.test(value.actor.slice(5)))) &&
        isNonEmptyString(value.path) &&
        value.path.length <= 2048 &&
        !/[\\:\p{Cc}]/u.test(value.path) &&
        value.path.split("/").every((part) => part && part !== "." && part !== "..");
      break;
    case "ready":
      valid =
        hasOnlyKeys(value, ...headerKeys, "sessionFile", "modelId", "modelIdentity") &&
        isNonEmptyString(value.sessionFile) &&
        validModelPair(value.modelId, value.modelIdentity);
      break;
    case "schedules_changed":
      valid = hasOnlyKeys(value, ...headerKeys);
      break;
    case "startup_failed":
      valid =
        hasOnlyKeys(value, ...headerKeys, "code") &&
        (value.code === "incompatible_session_readonly" ||
          value.code === "session_readonly_quarantined");
      break;
    default:
      return validateWorkerToDaemonFrame(value);
  }
  const header = validateLeaseHeader(value);
  if (!header.ok) return header;
  if (!valid || value.direction !== "worker_to_daemon")
    return fail("invalid_payload", "受管上行帧不合法");
  const budget = validateWireFrameBudget(value);
  return budget.ok ? ok(value as unknown as ManagedUp) : budget;
}
