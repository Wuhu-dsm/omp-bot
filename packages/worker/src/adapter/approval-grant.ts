/** 对不按单文件授予的工具，仅使用 SDK 授权库存储精确调用键。 */
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { type ApprovalCache, getApprovalGrants } from "@oh-my-pi/pi-coding-agent/tools/approval-cache";
import { approvalTreeSearchFolderKey } from "@oh-my-pi/pi-coding-agent/tools/approval-targets";
import type { ApprovalInvocation } from "./approval-scope.ts";

interface CacheBinding {
  /** 使用该共享库的当前桌面会话数。 */ users: number;
  /** SDK 实例原有的查询实现。 */ readonly present: ApprovalCache["present"];
}
const bound = new WeakMap<ApprovalCache, CacheBinding>();

function isPrecise(key: string): boolean {
  const separator = key.indexOf("\0");
  if (separator < 0) return true; // 桌面命令和代码使用独立的精确键。
  const target = key.slice(separator + 1);
  if (approvalTreeSearchFolderKey(target) !== undefined || /^proc:\/\//i.test(target)) return false;
  return !isAbsolute(target) || !/[/\\]$/.test(target);
}

/** 共享目录允许保留 TUI 授权库，但桌面执行器不消费其中既有的目录和目录树授权。 */
export function bindExactGrantPolicy(agentDir: string): () => void {
  const cache = getApprovalGrants(agentDir).global;
  let binding = bound.get(cache);
  if (!binding) {
    const present = cache.present;
    binding = { users: 0, present };
    bound.set(cache, binding);
    cache.present = keys => present.call(cache, keys.every(isPrecise) ? keys : keys.filter(isPrecise));
  }
  binding.users++;
  return () => {
    if (--binding.users === 0) {
      cache.present = binding.present;
      bound.delete(cache);
    }
  };
}

interface ExactGrant {
  /** 当前会话或长期授权已涵盖本次精确键。 */ readonly approved: boolean;
  /** 按用户选择记录本次精确键。 */ remember(always: boolean): void;
}

/** 保留 M1 既有键格式；意图是描述，不改变命令或代码的真实权限。 */
export function exactApprovalGrant(call: ApprovalInvocation, cwd: string): ExactGrant {
  const { session, tool, args } = call;
  const name = tool.name;
  const operation = name === "bash" ? [args.command, args.pty, args.name, args.ready, args.notify, args.timeout] :
    name === "eval" ? [args.language, args.code, args.reset, args.timeout] : args;
  const targets = tool.approvalCacheTargets?.(args);
  const key = "omp-bot:call:" + createHash("sha256").update(JSON.stringify([cwd, name, operation, targets])).digest("hex");
  const grants = getApprovalGrants(session.settings.getAgentDir(), session.sessionId);
  return {
    approved: grants.present([key]).has(key),
    remember(always) { grants.record(key, name, always ? "global" : "session"); },
  };
}
