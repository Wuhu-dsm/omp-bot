/** 只供隔离桌面验收构建使用：替换网络模型流，不替换 SDK、工具、UI、文件系统或回执。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { StreamFn } from "@oh-my-pi/pi-agent-core";
import type { ToolCall } from "@oh-my-pi/pi-ai";
import type { ManagedWriteChannel } from "../channel.js";
import { runWorker } from "../worker-host.js";

function tool(text: string): ToolCall | undefined {
  const id = randomUUID();
  if (text.includes("询问发布范围"))
    return {
      id,
      type: "toolCall",
      name: "ask",
      arguments: {
        html: '<form><p>请选择本轮发布范围</p><label><input name="scope" type="radio" value="local" checked>仅本地预览</label><label><input name="scope" type="radio" value="team">团队内测</label></form>',
      },
    };
  if (text.includes("委托整理讨论纪要"))
    return {
      id,
      type: "toolCall",
      name: "workspace_task",
      arguments: { prompt: "在子任务中撰写摘要" },
    };
  if (text.includes("在子任务中撰写摘要"))
    return {
      id,
      type: "toolCall",
      name: "workspace_write",
      arguments: { path: "摘要.txt", content: "子任务：核对里程碑。\n" },
    };
  if (text.includes("更新变更记录"))
    return {
      id,
      type: "toolCall",
      name: "workspace_write",
      arguments: { path: "变更记录.txt", content: "发布说明：会话切换时保留未发送的草稿。\n" },
    };
  if (text.includes("模拟落笔后失联"))
    return {
      id,
      type: "toolCall",
      name: "workspace_write",
      arguments: { path: "待核对.txt", content: "实际文件已变更，回执未送达。\n" },
    };
  return;
}

/** 文件已验证并封存，但终态尚未进入写管道：确定性覆盖真正的断联窗口。 */
function interruptReceipt(channel: ManagedWriteChannel): ManagedWriteChannel {
  let missing: string | undefined;
  return {
    get leaseEpoch() {
      return channel.leaseEpoch;
    },
    async requestPermit(intent) {
      await channel.requestPermit(intent);
      if (intent.path === "待核对.txt") missing = intent.writeId;
    },
    report(id, status) {
      if (status === "completed" && id === missing) process.exit(73);
      channel.report(id, status);
    },
    disconnect: () => channel.disconnect(),
  };
}

runWorker(async () => {
  assert(process.env.NODE_ENV === "test" && process.env.HOME === process.env.USERPROFILE);
  // Worker 的模块加载顺序也是验收项：共享配置预检通过后才能加载任何 SDK 实现。
  const { offlineAuth } = await import("./offline-agent.js");
  const { openSdkAgent } = await import("../sdk-adapter.js");
  const { offlineAssistant, offlineReply } = await import("./offline-stream.js");
  const { createAssistantMessageEventStream } = await import("@oh-my-pi/pi-ai");
  const streamFn: StreamFn = (model, context, options) => {
    assert.equal(`${model.provider}/${model.id}`, "openai/gpt-5", "主子会话必须保持预设模型");
    const last = context.messages.at(-1);
    const input =
      last?.role === "user" || last?.role === "developer" ? JSON.stringify(last.content) : "";
    if (input.includes("在子任务中撰写摘要")) assert.equal(last?.role, "developer");
    const call = tool(input);
    if (!call && !input.includes("梳理本次发布计划") && !input.includes("持续输出"))
      return offlineReply(model, context, options);
    const stream = createAssistantMessageEventStream();
    const message = offlineAssistant(model, call ? "toolUse" : "stop");
    stream.push({ type: "start", partial: message });
    if (call) {
      message.content.push(call);
      stream.push({ type: "toolcall_start", contentIndex: 0, partial: message });
      stream.push({ type: "toolcall_end", contentIndex: 0, toolCall: call, partial: message });
      stream.push({ type: "done", reason: "toolUse", message });
      return stream;
    }
    const block = { type: "text" as const, text: "" };
    message.content.push(block);
    stream.push({ type: "text_start", contentIndex: 0, partial: message });
    const parts = [
      "我会先核对工作区，再整理发布说明。",
      "\n\n第一步，检查本轮变更与未提交的文件。",
      "\n第二步，按模块归纳用户可见的调整。",
      "\n第三步，验证会话切换和草稿恢复。",
      "\n\n完成后，我会列出需要你确认的项目。",
    ];
    void (async () => {
      for (let i = 0; i < (input.includes("持续输出") ? 40 : parts.length); i++) {
        if (options?.signal?.aborted) {
          message.stopReason = "aborted";
          stream.push({ type: "error", reason: "aborted", error: message });
          return;
        }
        const delta = parts[i % parts.length] ?? "";
        block.text += delta;
        stream.push({ type: "text_delta", contentIndex: 0, delta, partial: message });
        await delay(480);
      }
      stream.push({ type: "text_end", contentIndex: 0, content: block.text, partial: message });
      stream.push({ type: "done", reason: "stop", message });
    })();
    return stream;
  };
  return async (config, guard, events, schedules, writes) => {
    assert(writes);
    // 不注入测试默认模型，验证桌面未指定模型时的真实预设选择和冷恢复。
    return openSdkAgent(
      config,
      guard,
      events,
      schedules,
      { streamFn, authStorage: await offlineAuth(config.agentDir) },
      interruptReceipt(writes),
    );
  };
});
