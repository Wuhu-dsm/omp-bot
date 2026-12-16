/** 上下文概览只传分类与数量，不把提示词、思考内容或工具参数送进历史。 */
export type ContextCategory = "system-prompt" | "instruction-files" | "skills" | "built-in-tools" | "custom-tools"
  | "user-messages" | "assistant-messages" | "assistant-thinking" | "tool-calls" | "tool-output";

/** 仅读取仍驻留在本会话内核中的上一轮快照。 */
export interface ContextPreviewQuery {
  /** 结算锚点，过期时不替换为其他轮次。 */ anchorId: string;
  /** 对应概览中的分类。 */ category: ContextCategory;
  /** 类内条目下标；不指定时列出条目摘要。 */ entry?: number;
  /** 列表的起始下标或脱敏正文的 UTF-16 偏移。 */ offset: number;
}

/** 只经主动查询传递，不属于可持久化的结算事件。 */
export type ContextPreviewPage = {
  /** 本页条目，按 SDK 顺序。 */ entries: {
    /** 条目标题。 */ label: string;
    /** 分摊前的独立词元估算，共享计量时省略。 */ tokens?: number;
    /** 脱敏文本的开头。 */ preview: string;
  }[];
  /** 本类条目总数。 */ total: number;
} | {
  /** 本页脱敏纯文本。 */ text: string;
  /** 还有正文时下一页的起始偏移。 */ next?: number;
};

/** 按词元加权的输入缓存命中率，分母不含模型输出。 */
export interface CacheUsage {
  /** 从缓存中读取的词元数。 */ read: number;
  /** 普通输入、缓存读取和缓存写入合计。 */ total: number;
}

/** 当前轮结束时的窗口快照；旧记录只有身份、总量和容量。 */
export interface ContextSnapshot {
  /** 实际模型。 */ modelId: string;
  /** 实际供应商。 */ provider: string;
  /** SDK 报告的占用词元。 */ tokens: number;
  /** SDK 报告的上下文容量。 */ contextWindow: number;
  /** 各类占用估算，合计等于当前窗口已用量。 */ categories?: Partial<Record<ContextCategory, number>>;
  /** 未用空间中为自动压缩预留的词元。 */ reserve?: number;
  /** 当前会话分支已有的压缩次数。 */ compactions?: number;
  /** 本轮最后一次模型请求的输入用量。 */ lastCache?: CacheUsage;
  /** 当前会话分支所有助手请求的输入用量，不含旁路请求。 */ sessionCache?: CacheUsage;
}
