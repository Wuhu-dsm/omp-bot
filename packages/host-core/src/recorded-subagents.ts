/** 仅投影活动父链上已存在的委派；不从晚到通知虚构任务，也不恢复任何授权。 */
import { isSubagentStreamEvent, type RecordedTurn, type SubagentEvent, type SubagentOrigin } from "@omp-bot/protocol";

const kinds: Record<SubagentEvent["kind"], true> = {
  start: true, message: true, tool: true, stream: true, retry: true, "retry-recovered": true, "retry-failed": true,
  handoff: true, stopping: true, finish: true, update: true,
};

function validOrigin(value: SubagentOrigin): boolean {
  return typeof value.name === "string" && typeof value.turnId === "string" && !!value.turnId &&
    typeof value.agentId === "string" && !!value.agentId && Object.keys(value).length === 3;
}

function valid(event: SubagentEvent): boolean {
  if (!event || typeof event.kind !== "string" || !Object.hasOwn(kinds, event.kind) || !Number.isFinite(event.at)) return false;
  for (const id of [event.id, event.agentId, event.turnId, event.batchId]) if (typeof id !== "string" || !id) return false;
  for (const key in event) {
    const value = event[key as keyof SubagentEvent];
    switch (key) {
      case "id": case "agentId": case "turnId": case "batchId": case "at": case "kind": break;
      case "canControl": case "beforeStart": if (typeof value !== "boolean") return false; break;
      case "from": if (value !== "parent" && value !== "child" && value !== "user") return false; break;
      case "status": if (value !== "done" && value !== "failed" && value !== "stopped") return false; break;
      case "avatar": if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 9) return false; break;
      case "attempt": case "limit": case "delayMs": if (!Number.isFinite(value)) return false; break;
      case "parentId": case "toolCallId": case "name": case "role": case "model": case "effort": case "text": case "toolName":
        if (typeof value !== "string") return false;
        break;
      case "stream":
        if (!isSubagentStreamEvent(value)) return false;
        break;
      default: return false;
    }
  }
  return true;
}

interface Group {
  /** 所属的完整结算。 */ record: RecordedTurn;
  /** 已记录实例到原始批次的映射。 */ batches: Map<string, string>;
  /** 终态和重放消息去重。 */ seen: Set<string>;
  /** 原轮可见正文数，迟到的消息只能出现在本轮内。 */ after: number;
}

/** 按原始轮次与实例绑定追记，原地整理一次性解析出的历史，不改磁盘。 */
export class RecordedSubagents {
  private readonly groups = new Map<string, Group>();

  /** 接受普通工具条目及类型正确的子级事实，缺字段不影响其余消息。 */
  bind(record: RecordedTurn, after: number): void {
    if (typeof record.turnId === "string" && !record.partial && !this.groups.has(record.turnId)) {
      this.groups.set(record.turnId, { record, after, batches: new Map(), seen: new Set() });
    }
    let keep = 0;
    for (const row of record.activities) {
      if (!row || (row.subagent !== undefined && (!row.subagent || !validOrigin(row.subagent)))) continue;
      if (row.event?.type === "subagent") {
        const fact = row.event.subagent;
        if (!fact || !valid(fact) || (record.turnId && record.turnId !== fact.turnId)) continue;
        let group = this.groups.get(fact.turnId);
        if (!group) {
          group = { record, after, batches: new Map(), seen: new Set() };
          this.groups.set(fact.turnId, group);
        }
        if (group.record !== record || group.seen.has(fact.id)) continue;
        group.seen.add(fact.id);
        group.batches.set(fact.agentId, fact.batchId);
        delete fact.canControl;
      }
      record.activities[keep++] = row;
    }
    record.activities.length = keep;
  }

  /** 脱离旧分支、重复、过期及形状错误的通知都不投影。 */
  append(fact: SubagentEvent): void {
    if (!valid(fact)) return;
    const group = this.groups.get(fact.turnId);
    if (!group || group.record.partial || group.seen.has(fact.id)) return;
    if (!group.batches.has(fact.agentId) && (fact.kind === "start" || fact.beforeStart)) {
      group.batches.set(fact.agentId, fact.batchId);
    }
    if (group.batches.get(fact.agentId) !== fact.batchId) return;
    delete fact.canControl;
    group.seen.add(fact.id);
    group.record.activities.push({ at: fact.at, after: group.after, event: { type: "subagent", subagent: fact } });
  }
}
