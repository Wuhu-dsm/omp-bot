import type { ValidationResult } from "./validators.js";
import { fail, isNonEmptyString, isRecord, isValidIsoTimestamp, ok } from "./validators.js";
import type { WorkerIsolationState } from "./worker-lifecycle.js";

/** GUI 会话创建来源。 */
export type SessionSourceKind = "gui_native" | "imported_from_tui" | "forked_from_gui";
/** 导入和分叉会话的继承定时任务激活规则。 */
export type InheritedSchedulesPolicy = "disabled_until_reconfirmed";

/** GUI 会话持久化元数据。 */
export type GuiSessionMeta = {
  /** GUI 会话标识。 */
  readonly sessionId: string;
  /** 已规范化的工作目录。 */
  readonly canonicalCwd: string;
  /** 工作目录在会话存储中的编码目录名。 */
  readonly encodedDirName: string;
  /** 最近使用的模型标识；尚未选定时为空。 */
  readonly modelId: string | null;
  /** 继承定时任务的默认激活策略。 */
  readonly inheritedSchedulesPolicy: InheritedSchedulesPolicy;
  /** 用户重新确认继承定时任务的 ISO 8601 时间；未确认时省略或为空。 */
  readonly schedulesReconfirmedAt?: string | null;
} & (
  | {
      /** 来自终端的导入会话。 */
      readonly sourceKind: "imported_from_tui";
      /** 导入边界，包含该节点及之前的节点均没有桌面快照。 */
      readonly importBoundaryEntryId: string;
    }
  | {
      /** GUI 新建或历史分叉的会话。 */
      readonly sourceKind: "gui_native" | "forked_from_gui";
    }
);

/** 文件还原资格及不允许的具体原因。 */
export type FileRestoreEligibility =
  | {
      /** 目标节点可以用于还原文件。 */
      readonly allowed: true;
    }
  | {
      /** 目标节点不允许还原文件。 */
      readonly allowed: false;
      /** 不允许还原的原因。 */
      readonly reason:
        | "pre_import_no_snapshot"
        | "missing_snapshot"
        | "session_readonly_quarantined";
    };

/** 根据历史树及快照索引预先计算的还原条件。 */
export interface FileRestoreContext {
  /** 目标是否位于导入边界或更早的历史中。 */
  readonly atOrBeforeImportBoundary: boolean;
  /** 是否存在与目标节点配对的桌面快照。 */
  readonly hasSnapshot: boolean;
  /** 会话当前的写权限。 */
  readonly isolationState: WorkerIsolationState;
}

/** 校验会话目录、模型、来源及持久化的定时任务状态。 */
export function validateGuiSessionMeta(value: unknown): ValidationResult<GuiSessionMeta> {
  return isRecord(value) &&
    isNonEmptyString(value.sessionId) &&
    isNonEmptyString(value.canonicalCwd) &&
    isNonEmptyString(value.encodedDirName) &&
    (value.modelId === null || isNonEmptyString(value.modelId)) &&
    (value.schedulesReconfirmedAt == null || isValidIsoTimestamp(value.schedulesReconfirmedAt)) &&
    value.inheritedSchedulesPolicy === "disabled_until_reconfirmed" &&
    (value.sourceKind === "imported_from_tui"
      ? isNonEmptyString(value.importBoundaryEntryId)
      : (value.sourceKind === "gui_native" || value.sourceKind === "forked_from_gui") &&
        value.importBoundaryEntryId === undefined)
    ? ok(value as unknown as GuiSessionMeta)
    : fail("invalid_payload", "会话元数据无效");
}

/** 检查文件还原资格，不访问实际文件或历史存储。 */
export function checkFileRestoreEligibility(context: FileRestoreContext): FileRestoreEligibility {
  if (context.isolationState === "readonly_quarantined") {
    return { allowed: false, reason: "session_readonly_quarantined" };
  }
  if (context.atOrBeforeImportBoundary) return { allowed: false, reason: "pre_import_no_snapshot" };
  return context.hasSnapshot ? { allowed: true } : { allowed: false, reason: "missing_snapshot" };
}

/** 导入及分叉会话须经用户重新确认才可激活继承定时任务。 */
export function shouldAutoActivateInheritedSchedules(meta: GuiSessionMeta): boolean {
  return meta.sourceKind === "gui_native" || isValidIsoTimestamp(meta.schedulesReconfirmedAt);
}
