/** Worker 不引入终端界面。按锁定版 /agents 的 parseGeneratedAgentSpec 校验模型草稿。 */
export interface SubagentDraft {
  /** 新建文件的代理标识，不接受路径。 */
  identifier: string;
  /** 提示父级何时使用此代理。 */
  whenToUse: string;
  /** 作为普通文本交给用户复核，不在生成会话内执行。 */
  systemPrompt: string;
}

/** OMP 新建代理时使用的标识格式，不用于限制已有文件的原生名称。 */
export function validNewAgentId(value: string): boolean {
  return value.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+){1,5}$/.test(value);
}

/** 只取创建向导三项字段；模型输出不能更改范围、启停、工具授权或传入文件名。 */
export function parseAgentDraft(raw: string): SubagentDraft | undefined {
  const text = raw.trim();
  // JSON 字符串里的 Markdown 围栏是提示词内容，不是包裹返回值的围栏。
  const start = text.indexOf('{');
  if (start < 0) return undefined;
  const json = text.slice(start, text.lastIndexOf('}') + 1);
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  if (!data || typeof data !== 'object') return undefined;
  const { identifier, whenToUse, systemPrompt } = data as Partial<SubagentDraft>;
  if (typeof identifier !== 'string' || typeof whenToUse !== 'string' || typeof systemPrompt !== 'string') return undefined;
  const draft = { identifier: identifier.trim(), whenToUse: whenToUse.trim(), systemPrompt: systemPrompt.trim() };
  if (!validNewAgentId(draft.identifier) || !draft.whenToUse.toLowerCase().startsWith('use this agent when') ||
      !draft.systemPrompt || draft.whenToUse.includes('\0') || draft.systemPrompt.includes('\0')) return undefined;
  return draft;
}
