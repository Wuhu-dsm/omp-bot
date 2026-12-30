type Result = { details?: { exitCode?: number; action?: string; serverName?: string }; isError?: boolean; content?: { text?: string }[] };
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
const labels: Record<string, string> = {
  read: "读取文件", write: "写入文件", edit: "编辑文件", grep: "检索内容", glob: "查找文件",
  bash: "运行命令", ast_grep: "语法查找", ast_edit: "语法修改", lsp: "语法诊断",
  ask: "交互问答", propose: "计划提案", find: "语义检索", resolve: "应用预览", reject: "放弃预览",
};

// The SDK reports an unavailable diagnostics service as a successful
// tool response with an empty server list. Keep the provider result intact.
export function diagnosticUnavailable(tool?: string, details?: Result["details"]) {
  return tool === "lsp" && details?.action === "diagnostics" && details.serverName === "";
}

export function toolEvents(onProgress: (progress: Progress) => void, isLocal?: (name: string) => boolean) {
  const sizes = new Map<string, number>();
  return (event: RunEvent) => {
    const m = event.assistantMessageEvent;
    const part = event.type === "message_update" && m?.type.startsWith("toolcall_")
      ? m.toolCall ?? m.partial?.content?.[m.contentIndex] : undefined;
    const id = part?.id ?? event.toolCallId, tool = part?.name ?? event.toolName;
    if (!id || !/^[A-Za-z0-9_:.|-]{1,160}$/.test(id) || !tool) return;
    const local = isLocal?.(tool);
    const known = local || Object.hasOwn(labels, tool);
    const label = local ? "本地服务" : known ? labels[tool] : "未授权工具";
    const emit = (state: Progress["state"], detail: string) =>
      onProgress({ tool: known ? tool : "unsupported", toolCallId: id, state, summary: label + " · " + detail });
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
        if (diagnosticUnavailable(tool, event.result?.details)) {
          emit("blocked", "诊断服务不可用");
          break;
        }
        const failed = !!(event.isError || event.result?.isError);
        const blocked = !known || failed && event.result?.content?.some(c =>
          /项目权限不足|未启用此工具|denied by|blocked by|no interactive UI|not found/i.test(c.text ?? ""));
        const code = event.result?.details?.exitCode;
        emit(blocked ? "blocked" : failed ? "failed" : "completed",
          (blocked ? "已阻止" : failed ? "失败" : "完成") + (Number.isInteger(code) ? "，退出码 " + code : ""));
        break;
      }
    }
  };
}
export type { Progress };
