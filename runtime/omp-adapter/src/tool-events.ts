type Result = { details?: { exitCode?: number; action?: string; serverName?: string }; isError?: boolean };
type Call = { id?: string; name?: string; type?: string };
export type RunEvent = {
  message?: object;
  type: string;
  toolCallId?: string;
  toolName?: string;
  result?: Result;
  isError?: boolean;
  assistantMessageEvent?: {
    type: string;
    delta: string;
    contentIndex: number;
    partial?: { content?: Call[] };
    toolCall?: Call;
  };
};
type Progress = {
  tool: string;
  toolCallId: string;
  state: "arguments" | "running" | "progress" | "completed" | "failed" | "blocked";
  summary: string;
};
export function toolEvents(onProgress: (progress: Progress) => void, isActive: (name: string) => boolean,
  takeDenied: (id: string) => boolean) {
  const sizes = new Map<string, number>();
  return (event: RunEvent) => {
    const m = event.assistantMessageEvent;
    const part = event.type === "message_update" && m?.type.startsWith("toolcall_")
      ? m.toolCall ?? m.partial?.content?.[m.contentIndex] : undefined;
    const id = part?.id ?? event.toolCallId, tool = part?.name ?? event.toolName;
    if (!id || !/^[A-Za-z0-9_:.|-]{1,160}$/.test(id) || !tool) return;
    // Assistant-supplied names can contain arbitrary data. Publish only names
    // the SDK has made available to this session and that fit the IPC contract.
    const visibleName = /^[A-Za-z0-9_-]{1,96}$/.test(tool) && isActive(tool) ? tool : undefined;
    const emit = (state: Progress["state"], detail: string) =>
      onProgress({ tool: visibleName ?? "tool", toolCallId: id, state, summary: (visibleName ?? "工具") + " · " + detail });
    if (part) {
      const size = (sizes.get(id) ?? 0) + (m?.type === "toolcall_delta" ? Buffer.byteLength(m.delta) : 0);
      sizes.set(id, size);
      emit("arguments", size ? "接收参数 " + size + " 字节" : "接收参数");
      return;
    }
    switch (event.type) {
      case "tool_execution_start":
        emit("running", "处理中");
        break;
      case "tool_execution_update":
      case "tool_stream_update":
        emit("progress", "更新中");
        break;
      case "tool_execution_end": {
        sizes.delete(id);
        const denied = takeDenied(id);
        const failed = !!(event.isError || event.result?.isError);
        const code = event.result?.details?.exitCode;
        const suffix = Number.isInteger(code) ? "，退出码 " + code : "";
        if (failed && denied) emit("blocked", "已拒绝" + suffix);
        else emit(failed ? "failed" : "completed", (failed ? "失败" : "完成") + suffix);
        break;
      }
    }
  };
}
export type { Progress };
