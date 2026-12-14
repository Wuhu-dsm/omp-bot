/** 将受管 SDK 事件变成 M0 投影，进程管道只接收已经预算好的帧。 */

import { randomUUID } from "node:crypto";
import type { AgentMessage } from "@oh-my-pi/pi-agent-core";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session-events";
import type {
  ProjectedMessage,
  ProjectedSessionEvent,
  SessionLeaseHeader,
} from "@omp-bot/contracts";
import { isNonNegativeInt, isRecord, validateProjectedSessionEvent } from "@omp-bot/contracts";
import { writePayload } from "./artifact-store.js";
import type { EventBudget } from "./projection-budget.js";
import { createEventBudget, fitPreviews } from "./projection-budget.js";
import type { MessageView } from "./projection-messages.js";
import {
  fitMessage,
  fitMessageGroup,
  projectDelta,
  summarizeMessage,
} from "./projection-messages.js";
import { queuePreview } from "./projection-queue.js";
import { projectTool } from "./projection-tools.js";

export { readArtifact, writeArtifact } from "./artifact-store.js";

/** 会话租约内稳定关联消息快照；未实现的原生事件不产生帧或序号。 */
export function createProjection(
  artifactDir: string,
): (raw: unknown, header: SessionLeaseHeader) => ProjectedSessionEvent | undefined {
  const prefix = randomUUID();
  const ids = new WeakMap<AgentMessage, string>();
  const refs = new Map<string, ProjectedMessage>();
  let next = 0;
  let streamingAssistant: string | undefined;
  let endedAssistant: string | undefined;

  function idOf(message: AgentMessage, associate?: string): string {
    const id = ids.get(message) ?? associate ?? `${prefix}:${next++}`;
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
            ? { resumedToolCallIds: raw.resumedToolCallIds }
            : {}),
        };
      case "turn_start":
        streamingAssistant = undefined;
        endedAssistant = undefined;
        return { type };
      case "message_start":
      case "message_end": {
        const assistant = raw.message.role === "assistant";
        const messageView = view(
          raw.message,
          assistant && type === "message_end" ? streamingAssistant : undefined,
          type === "message_start",
        );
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
        const event = fitMessageGroup(
          artifactDir,
          fits,
          raw.messages.map((item) => view(item)),
          (messages) => ({ type, messages }),
          (messagesRef) => ({ type, messagesRef }),
        );
        refs.clear();
        streamingAssistant = undefined;
        endedAssistant = undefined;
        return event;
      }
      case "agent_pause": {
        const flags = { type, yielded: raw.yielded, awaiting: raw.awaiting };
        return fitMessageGroup(
          artifactDir,
          fits,
          raw.messages.map((item) => view(item)),
          (messages) => ({ ...flags, messages }),
          (messagesRef) => ({ ...flags, messagesRef }),
        );
      }
      case "tool_execution_start":
      case "tool_execution_update":
      case "tool_execution_end":
      case "tool_stream_update":
        return projectTool(raw, artifactDir, fits);
      case "queue_update": {
        const { steering, followUp, liveSteered } = raw;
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
        return undefined;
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
