/** 将受管 SDK 事件投影到工作台，进程管道只接收已经预算好的帧。 */

import { randomUUID } from "node:crypto";
import type { AgentMessage } from "@oh-my-pi/pi-agent-core";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session-events";
import type {
  ProjectedMessage,
  ProjectedSessionEvent,
  SessionLeaseHeader,
} from "@omp-bot/contracts";
import {
  isNonNegativeInt,
  isRecord,
  isStringArray,
  validateProjectedSessionEvent,
} from "@omp-bot/contracts";
import { writePayload } from "./artifact-store.js";
import type { EventBudget } from "./projection-budget.js";
import { createEventBudget, fitPreviews } from "./projection-budget.js";
import type { ProjectionContext } from "./projection-context.js";
import { projectUsageDetail, projectWakeSources } from "./projection-context.js";
import { boundedList } from "./projection-fields.js";
import type { MessageView } from "./projection-messages.js";
import {
  fitMessage,
  fitMessageGroup,
  projectDelta,
  summarizeMessage,
} from "./projection-messages.js";
import { queuePreview } from "./projection-queue.js";
import { projectSessionMetadata } from "./projection-session-events.js";
import { projectTool } from "./projection-tools.js";

export { readArtifact, writeArtifact } from "./artifact-store.js";

/** 关联实时消息快照与冷历史，未知未来事件不产生帧或序号。 */
export function createProjection(
  artifactDir: string,
  readContext?: () => ProjectionContext | undefined,
): (raw: unknown, header: SessionLeaseHeader) => ProjectedSessionEvent | undefined {
  const prefix = randomUUID();
  const ids = new WeakMap<AgentMessage, string>();
  const timestampCounts = new Map<string, number>();
  const pendingUsers = new Map<number, string>();
  const refs = new Map<string, ProjectedMessage>();
  let next = 0;
  let streamingAssistant: string | undefined;
  let endedAssistant: string | undefined;

  function idOf(message: AgentMessage, associate?: string): string {
    const known = ids.get(message) ?? associate;
    let id: string;
    if (known !== undefined) {
      id = known;
    } else if (
      message.role === "toolResult" &&
      typeof message.toolCallId === "string" &&
      message.toolCallId
    ) {
      id = `toolResult:${message.toolCallId}`;
    } else if (
      (message.role === "user" || message.role === "assistant") &&
      isNonNegativeInt(message.timestamp)
    ) {
      const base = `${message.role}:${message.timestamp}`;
      const seen = timestampCounts.get(base) ?? 0;
      timestampCounts.set(base, seen + 1);
      id = seen === 0 ? base : `${base}:${seen}`;
    } else {
      id = `${prefix}:${next++}`;
    }
    ids.set(message, id);
    return id;
  }

  function view(message: AgentMessage, associate?: string, headerOnly = false): MessageView {
    const id = idOf(message, associate);
    const existing = !headerOnly && refs.get(id);
    return existing ? { message: existing } : summarizeMessage(message, id, headerOnly);
  }

  function project(raw: AgentSessionEvent, fits: EventBudget): ProjectedSessionEvent | undefined {
    const { type } = raw;
    switch (type) {
      case "agent_start":
        streamingAssistant = undefined;
        endedAssistant = undefined;
        return {
          type,
          ...(raw.resumedToolCallIds !== undefined
            ? { resumedToolCallIds: boundedList(raw.resumedToolCallIds, (id) => id) }
            : {}),
        };
      case "turn_start":
        streamingAssistant = undefined;
        endedAssistant = undefined;
        return { type };
      case "message_start":
      case "message_end": {
        const { message } = raw;
        const assistant = message.role === "assistant";
        const userTimestamp =
          message.role === "user" && isNonNegativeInt(message.timestamp)
            ? message.timestamp
            : undefined;
        const associated = assistant
          ? streamingAssistant
          : userTimestamp !== undefined
            ? pendingUsers.get(userTimestamp)
            : undefined;
        const messageView = view(
          message,
          type === "message_end" ? associated : undefined,
          type === "message_start",
        );
        if (userTimestamp !== undefined) {
          if (type === "message_start")
            pendingUsers.set(userTimestamp, messageView.message.messageId);
          else pendingUsers.delete(userTimestamp);
        }
        if (assistant) {
          if (type === "message_start") streamingAssistant = messageView.message.messageId;
          else {
            streamingAssistant = undefined;
            endedAssistant = messageView.message.messageId;
          }
        }
        const event = fitMessage(artifactDir, fits, messageView, (message) => ({ type, message }));
        if (event.type === "message_end" && event.message?.payloadRef) {
          refs.set(event.message.messageId, event.message);
        }
        return event;
      }
      case "message_update": {
        // SDK 为每个增量制作新快照，同一流必须复用消息标识。
        const id = idOf(
          raw.message,
          raw.message.role === "assistant" ? streamingAssistant : undefined,
        );
        if (raw.message.role === "assistant") streamingAssistant = id;
        return projectDelta(raw.assistantMessageEvent, id, artifactDir, fits);
      }
      case "turn_end": {
        const message = view(
          raw.message,
          raw.message.role === "assistant" ? endedAssistant : undefined,
        );
        const tools = raw.toolResults.map((item) => view(item));
        return fitMessageGroup(
          artifactDir,
          fits,
          [message, ...tools],
          ([head, ...toolResults]) => ({
            type,
            ...(head && { message: head }),
            toolResults,
          }),
          (payloadRef) => ({ type, payloadRef }),
          ([message, ...toolResults]) => ({ message, toolResults }),
        );
      }
      case "agent_end": {
        const context = readContext?.();
        const telemetry = context?.telemetry && projectUsageDetail(context.telemetry);
        const fields = {
          type,
          ...(context?.sessionUsage !== undefined && { sessionUsage: context.sessionUsage }),
          ...(telemetry !== undefined && { telemetry }),
        };
        const event = fitMessageGroup(
          artifactDir,
          fits,
          raw.messages.map((item) => view(item)),
          (messages) => ({ ...fields, messages }),
          (messagesRef) => ({ ...fields, messagesRef }),
        );
        refs.clear();
        pendingUsers.clear();
        streamingAssistant = undefined;
        endedAssistant = undefined;
        return event;
      }
      case "agent_pause": {
        const sources = readContext?.()?.wakeSources;
        const flags = {
          type,
          yielded: raw.yielded,
          awaiting: raw.awaiting,
          ...(sources !== undefined && { wakeSources: projectWakeSources(sources) }),
        };
        return fitMessageGroup(
          artifactDir,
          fits,
          raw.messages.map((item) => view(item)),
          (messages) => ({ ...flags, messages }),
          (messagesRef) => ({ ...flags, messagesRef }),
        );
      }
      case "irc_message":
        return fitMessage(artifactDir, fits, view(raw.message), (message) => ({ type, message }));
      case "tool_execution_start":
      case "tool_execution_update":
      case "tool_execution_end":
      case "tool_stream_update":
        return projectTool(raw, artifactDir, fits);
      case "queue_update": {
        const { steering, followUp, liveSteered } = raw;
        if (!isStringArray(steering) || !isStringArray(followUp)) {
          throw new TypeError("原生队列内容不是文本列表");
        }
        if (!isNonNegativeInt(liveSteered) || liveSteered > steering.length) {
          throw new TypeError("原生队列的已采纳插话计数无效");
        }
        const snapshot = { steering, followUp, liveSteered };
        const inline = { type, ...snapshot };
        if (fits(inline)) return inline;
        const payloadRef = writePayload(artifactDir, "queue_payload", snapshot);
        const preview = { steering: queuePreview(steering), followUp: queuePreview(followUp) };
        const reduced = fits(
          { type, ...preview, liveSteered, steeringTruncated: true, payloadRef },
          false,
        )
          ? preview
          : { steering: [], followUp: [] };
        return fitPreviews(
          (clip) => ({
            type,
            ...reduced,
            liveSteered,
            steeringTruncated: reduced.steering.length < steering.length,
            payloadRef: clip(payloadRef),
          }),
          fits,
        );
      }
      default:
        return projectSessionMetadata(raw);
    }
  }

  return (raw, header) => {
    if (!isRecord(raw) || typeof raw.type !== "string") return undefined;
    let budget: EventBudget | undefined;
    const fits: EventBudget = (event, spilled) => {
      budget ??= createEventBudget(header);
      return budget(event, spilled);
    };
    const event = project(raw as unknown as AgentSessionEvent, fits);
    if (!event) return undefined;
    const valid = validateProjectedSessionEvent(event);
    if (!valid.ok) throw new TypeError(valid.error.message);
    const spilled =
      (event.type === "tool_execution_end" || event.type === "tool_execution_update") &&
      Boolean(event.artifacts?.length);
    if (!fits(event, spilled)) throw new RangeError("会话投影超过整帧预算");
    return event;
  };
}
