/** 预读会话日志，拒绝上游会跳过或自动修复的损坏。 */
import { closeSync, fstatSync, openSync, readdirSync, readSync } from "node:fs";
import { basename, join } from "node:path";
import {
  MAX_THINKING_SUFFIX_OPTIONS,
  splitThinkingSuffix,
  splitUpstreamRouting,
} from "@oh-my-pi/pi-coding-agent/config/model-selector";
import { getRestorableSessionModels } from "@oh-my-pi/pi-coding-agent/session/session-context";
import {
  CURRENT_SESSION_VERSION,
  type SessionHeader,
} from "@oh-my-pi/pi-coding-agent/session/session-entries";
import { sessionHeaderFromPrefix } from "@oh-my-pi/pi-coding-agent/session/session-header-id";
import { visitEntriesFromFileStream } from "@oh-my-pi/pi-coding-agent/session/session-loader";
import type { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import type { ConfiguredThinkingLevel } from "@oh-my-pi/pi-coding-agent/utils/render-utils";
import { formatManagedModelId, type ManagedModelIdentity } from "@omp-bot/contracts";
import { inspectStoragePath, ManagedStorageError } from "./managed-storage-paths.js";

const prefix = Buffer.allocUnsafe(4096);
const maxHeaderBytes = 1024 * 1024;

/** 验证 ID 可作为原生文件名的末尾，而不接受任意路径。 */
export function assertManagedSessionId(id: string): void {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id))
    throw new ManagedStorageError("租约会话 ID 不能用于文件名");
}

function requireV3(header: SessionHeader | undefined): SessionHeader {
  if (
    !header ||
    header.version !== CURRENT_SESSION_VERSION ||
    typeof header.cwd !== "string" ||
    typeof header.timestamp !== "string" ||
    !Number.isFinite(Date.parse(header.timestamp))
  ) {
    throw new ManagedStorageError("会话日志头损坏或版本不受支持", true);
  }
  return header;
}

/** 只读取有界会话头；严格启动另外检查末尾换行及全部 JSONL 记录。 */
export function readManagedHeader(file: string): SessionHeader {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    if (size === 0 || readSync(fd, prefix, 0, 1, size - 1) !== 1 || prefix[0] !== 10) {
      throw new ManagedStorageError("会话日志末尾缺失或未完整落盘", true);
    }
    const count = readSync(fd, prefix, 0, prefix.length, 0);
    const found = sessionHeaderFromPrefix(prefix.subarray(0, count));
    if (found || count < prefix.length) return requireV3(found?.header);
    const buffer = Buffer.allocUnsafe(Math.min(maxHeaderBytes, size));
    const bytes = buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0));
    return requireV3(sessionHeaderFromPrefix(bytes)?.header);
  } finally {
    closeSync(fd);
  }
}

/** 拒绝上游宽容解析中的坏记录及重复会话头，不原地迁移或修复。 */
export async function inspectManagedJournal(file: string): Promise<SessionHeader> {
  const header = readManagedHeader(file);
  let seenHeader = false;
  const corrupt = () => {
    throw new ManagedStorageError("会话日志含有损坏或重复的记录", true);
  };
  await visitEntriesFromFileStream(
    file,
    (entry) => {
      if (!seenHeader) {
        if (entry?.type !== "session" || entry.id !== header.id) corrupt();
        seenHeader = true;
        return;
      }
      if (
        !entry ||
        typeof entry.type !== "string" ||
        entry.type === "session" ||
        typeof entry.id !== "string"
      )
        corrupt();
    },
    { throwIfMissing: true, onMalformedRecord: corrupt },
  );
  if (!seenHeader) corrupt();
  return header;
}

/** 仅扫描模型恢复所需的分支元数据，不构造整个对话上下文。 */
export function managedModelSelector(manager: SessionManager): string | undefined {
  const branch = manager.getModelBranchView();
  const role = manager.getLastModelChangeRole();
  const models: Record<string, string> = Object.create(null);
  let inferred: string | undefined;
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry?.type === "model_change" && entry.model?.trim()) {
      const key = entry.role ?? "default";
      if (key === "default" || key === role) models[key] ??= entry.model.trim();
    } else if (
      inferred === undefined &&
      entry?.type === "message" &&
      entry.message.role === "assistant" &&
      entry.message.model !== "<synthetic>"
    ) {
      inferred = `${entry.message.provider}/${entry.message.model}`;
    }
    if (models.default && (!role || models[role])) break;
  }
  if (models.default === undefined && inferred !== undefined) models.default = inferred;
  return getRestorableSessionModels(models, role)[0];
}

/** 仅剥离最外层单个思考等级后缀（兼容 model:level@host 与 model@host:level），不递归解析剩余 ID。 */
export function splitManagedThinkingLevel(selector: string):
  | {
      /** 去掉最外层思考等级后的完整模型身份字符串。 */
      base: string;
      /** 剥离出的最外层思考等级。 */
      level: ConfiguredThinkingLevel;
      /** 该等级是否位于 `@upstream` 固定路由之前。 */
      beforeRoute: boolean;
    }
  | undefined {
  const slash = selector.indexOf("/");
  if (slash <= 0 || !selector.includes(":")) return;
  const direct = splitThinkingSuffix(selector, slash, MAX_THINKING_SUFFIX_OPTIONS);
  if (direct.level) return { base: direct.base, level: direct.level, beforeRoute: false };
  const route = splitUpstreamRouting(selector);
  if (!route) return;
  const routed = splitThinkingSuffix(route.base, slash, MAX_THINKING_SUFFIX_OPTIONS);
  if (routed.level) {
    return {
      base: `${routed.base}@${route.upstream}`,
      level: routed.level,
      beforeRoute: true,
    };
  }
}

/** 只枚举可能的单层等级解释，不据此决定模型身份。 */
export function selectorWithoutLevel(selector: string): string | undefined {
  return splitManagedThinkingLevel(selector)?.base;
}

/** 读取当前活动分支的受管模型选择器，忽略空字符串占位。 */
export function activeManagedModelSelector(manager: SessionManager): string | undefined {
  const local = manager.getSessionLocalModelChange()?.model?.trim();
  return local || managedModelSelector(manager);
}

/** 这里只排除明确冲突；可能是等级的后缀、字面 ID 与固定路由，须由受管模型目录做最终裁决。 */
export function assertManagedModel(
  manager: SessionManager,
  expected: string | null,
  identity?: ManagedModelIdentity | null,
): void {
  if (identity && formatManagedModelId(identity) !== expected) {
    throw new ManagedStorageError("登记的结构化模型身份与模型标识不一致");
  }
  if (expected === null) return;
  const saved = activeManagedModelSelector(manager);
  if (saved === undefined || saved === expected || selectorWithoutLevel(saved) === expected) return;
  throw new ManagedStorageError("恢复的会话模型与登记模型不一致");
}

/** 使用原生文件名契约，检查路径归属与 ID 完整匹配。 */
export function isNativeSessionFile(file: string, id: string): boolean {
  const name = basename(file);
  const prefix = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z_/.exec(name)?.[0];
  return prefix !== undefined && name.slice(prefix.length) === `${id}.jsonl`;
}

/** ready 之前被强杀时，按受控 ID 找回单一已发布日志，不另建兄弟文件。 */
export function findManagedJournal(guiRoot: string, id: string): string | null {
  if (!inspectStoragePath(guiRoot, "directory").stat) return null;
  let match = null;
  for (const bucket of readdirSync(guiRoot, { withFileTypes: true })) {
    if (!bucket.isDirectory()) continue;
    const dir = inspectStoragePath(join(guiRoot, bucket.name), "directory").path;
    for (const name of readdirSync(dir)) {
      if (!isNativeSessionFile(name, id)) continue;
      if (match !== null) throw new ManagedStorageError("受管根内存在多个同 ID 会话日志");
      match = join(dir, name);
    }
  }
  return match;
}
