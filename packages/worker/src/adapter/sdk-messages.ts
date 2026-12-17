/** 将 OMP SDK 透出的常见英文模型错误与通知统一转为简体中文，保留模型标识等技术专有词。 */

interface MessageRule {
  /** 匹配上游英文消息的正则。 */ pattern: RegExp;
  /** 将命中内容转换为简体中文说明。 */ format: (match: RegExpMatchArray) => string;
}

const ERROR_RULES: readonly MessageRule[] = [
  {
    pattern: /^No API key for (.+)$/i,
    format: (match) => `模型 ${match[1]!.trim()} 未配置鉴权或凭证已失效，请检查供应商设置后重试`,
  },
  {
    pattern: /^Retry fallback model not found:\s*(.+)$/i,
    format: (match) => `未找到备用模型：${match[1]!.trim()}`,
  },
  {
    pattern: /^Model\s+"?([^"]+)"?\s+not found\.?$/i,
    format: (match) => `未在模型目录中找到目标模型：${match[1]!.trim()}`,
  },
  {
    pattern: /^Agent is already processing/i,
    format: () => "当前轮次尚未结束，请稍候或选择排队发送",
  },
  {
    pattern: /^Prompt(?:\s+was)?\s+dropped/i,
    format: () => "当前消息已被取消，请重新发送",
  },
  {
    pattern: /^Agent session is closed\.?$/i,
    format: () => "会话已关闭，请重新打开后再试",
  },
  {
    pattern: /^Agent session has no active model\.?$/i,
    format: () => "当前会话没有可用模型，请重新选择模型",
  },
  {
    pattern: /^Cannot switch\b/i,
    format: () => "当前轮次正在运行，切换将在下一轮生效",
  },
];

const NOTICE_RULES: readonly MessageRule[] = [
  {
    pattern: /^Fast mode was refused for the account serving this turn/i,
    format: () => "当前账号不支持快速模式，已自动以标准速度重试",
  },
  {
    pattern: /^Priority\/fast mode rejected for this model/i,
    format: () => "当前模型暂不支持快速模式，已自动切回标准速度",
  },
  {
    pattern: /^No available account offers the selected service tier for this model/i,
    format: () => "暂无支持所选响应速度的账号，当前以标准速度运行",
  },
  {
    pattern: /^Model\s+(.+?)\s+(?:is\s+)?unavailable/i,
    format: (match) => `模型 ${match[1]!.trim()} 暂不可用，请重新选择或检查供应商配置`,
  },
  {
    pattern: /^Failed to apply tool settings:/i,
    format: () => "工具设置未能应用，已保留当前配置",
  },
  {
    pattern: /^Failed to apply security settings:/i,
    format: () => "安全设置未能应用，已保留当前配置",
  },
  {
    pattern: /^Failed to apply memory settings:/i,
    format: () => "记忆设置未能应用，已保留当前配置",
  },
  {
    pattern: /^Post-turn maintenance failed:/i,
    format: () => "轮次收尾维护失败，不影响后续对话",
  },
];

function applyRules(raw: string, rules: readonly MessageRule[]): string {
  const trimmed = raw.trim();
  for (const rule of rules) {
    const match = trimmed.match(rule.pattern);
    if (match) return rule.format(match);
  }
  return raw;
}

/** 本地化 SDK 抛出的已知英文错误，未知错误保持原脱敏文本以便排障。 */
export function localizeSdkError(message: string): string {
  return applyRules(message, ERROR_RULES);
}

/** 本地化 SDK 发出的已知英文运行时提示，避免直接向界面弹出英文 Toast。 */
export function localizeSdkNotice(message: string): string {
  return applyRules(message, NOTICE_RULES);
}
