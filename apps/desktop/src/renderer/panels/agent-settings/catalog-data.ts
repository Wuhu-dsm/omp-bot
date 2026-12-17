/** 界面仅投影 SDK 返回的目录、优先级及解析结果，不自行查找或写配置。 */
import type { AgentDefinitionScope, AgentModelRole, AgentOverrideProperty, AgentSettingsAgent, AgentSettingsSnapshot,
  ModelSummary } from '@omp-bot/protocol';

/** 左栏的配置目录。 */
export type SettingsTab = 'models' | 'agents';

/** 模型角色的用途。 */
const roleLabels: Record<string, string> = {
  default: '默认对话', vision: '视觉理解', plan: '方案规划', commit: '提交说明',
  tiny: '轻量任务', memory: '记忆整理', widget: '任务组件', image: '图像生成',
  web: '联网搜索', speech: '语音合成', dictation: '语音听写', judge: '结果评判',
  smol: '快速探索', slow: '深入分析', task: '通用任务', advisor: '审阅顾问',
};

/** 未收录的角色仍可按原生标识搜索与配置。 */
export function roleLabel(id: AgentModelRole) {
  return Object.hasOwn(roleLabels, id) ? roleLabels[id] : '模型角色';
}

/** SDK 定义来源的显示顺序。 */
export const sourceLabels = { project: '项目', user: '全局', bundled: '内置' } as const;
/** 允许独立修改与清除的覆盖项。 */
export const propertyLabels: Record<AgentOverrideProperty, string> = {
  model: '模型', prewalk: '预研模型', advisor: '顾问模型',
};
/** 原生档位的简中显示名；未知值保留原生标识。 */
export const effortLabels: Readonly<Record<string, string>> = {
  off: '关闭', auto: '自动', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '极高',
  max: '最大', persistent: '持续', inherit: '继承',
};

/** 使用完整供应商和模型标识，避免同名模型混淆。 */
export function modelKey(model: ModelSummary) {
  return `${model.provider}/${model.id}`;
}

interface Selector {
  /** 原生选择项，不含已识别的思考后缀。 */ base: string;
  /** 仅单项表达式可编辑思考后缀。 */ effort?: string;
}

/** 完整 ID 优先；只剥离单个表达式上原生已知的思考后缀。 */
export function splitSelector(value: string | undefined, data: AgentSettingsSnapshot): Selector {
  const base = value?.trim() ?? '';
  if (!base || base.includes(',') || data.models.some(model => modelKey(model) === base || model.id === base)) return { base };
  const delimiter = base.lastIndexOf(':');
  const effort = base.slice(delimiter + 1);
  return delimiter > 0 && Object.hasOwn(effortLabels, effort) ? { base: base.slice(0, delimiter), effort } : { base };
}

/** 改档时保留显式换模，恢复时不将继承的模型或项目覆盖固定到全局。 */
export function effortOverride(agent: AgentSettingsAgent, level: string, data: AgentSettingsSnapshot): string | null {
  // SDK 候选已展开角色，写覆盖必须保留原始选择，未声明时使用原生默认角色。
  const inherited = agent.model?.join(',') || '@default';
  const { base } = splitSelector(agent.globalOverrides?.model ?? inherited, data);
  if (level) return `${base}:${level}`;
  return base === splitSelector(inherited, data).base ? null : base;
}

/** 在可用目录定位 SDK 解析的模型，不以目录第一项猜测解析结果。 */
export function resolvedModel(value: string | undefined, data: AgentSettingsSnapshot) {
  const { base } = splitSelector(value, data);
  return data.models.find(model => modelKey(model) === base)
    ?? data.models.find(model => model.id === base);
}

/** 支持能力以原生摘要为准。 */
export function effortChoices(model: ModelSummary) {
  return model.efforts.length ? [...(model.supportsOff ? ['off'] : []), 'auto', ...model.efforts] : [];
}

/** 使用原生生效表达式计算直接引用，不把间接匹配或历史任务列为引用者。 */
export function roleReferences(role: AgentModelRole, data: AgentSettingsSnapshot) {
  const matches = (value: string) => value.split(',').some(part => {
    const { base } = splitSelector(part, data);
    return base === `@${role}` || base === `pi/${role}`;
  });
  // effectiveModelPatterns 已解析角色；引用列表必须检查覆盖或定义中的原始选择。
  return data.agents.filter(agent => (agent.overrideModel ? matches(agent.overrideModel) : agent.model?.some(matches))
    || (agent.prewalk && matches(agent.prewalk)) || (agent.advisor && matches(agent.advisor)));
}

/** 只要逻辑名称不变，翻页、刷新、同名定义回退及主题切换都不重抽头像。 */
export function definitionAvatar(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (Math.imul(hash, 31) + name.charCodeAt(i)) >>> 0;
  return hash % 10;
}

/** 根据用语和原始标识进行多词匹配，可跨列命中同一项。 */
export function catalogFilter(query: string) {
  const words = query.trim().toLowerCase().split(/\s+/);
  return (...fields: (string | undefined)[]) => {
    const text = fields.join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  };
}

interface DefinitionDestination {
  /** 仅作展示的目标文件或所在目录，不能随写入请求传回。 */ target: string;
  /** 当前标识能否在选择层新建。 */ valid: boolean;
  /** 本地可知的标识错误或同层冲突。 */ issue?: string;
  /** 新建后 SDK 发现范围或生效结果可能变化的说明。 */ note?: string;
}

/** 将原生发现位置和实际新建目录区分开，不把祖先的同名定义当作本地冲突。 */
export function definitionDestination(data: AgentSettingsSnapshot, scope: AgentDefinitionScope, id: string): DefinitionDestination {
  const folder = scope === 'project' ? data.projectAgentsPath : data.userAgentsPath;
  const identifierFormat = id.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+){1,5}$/.test(id);
  const match = identifierFormat ? data.agents.find(agent => agent.name === id) : undefined;
  const issue = match?.source === scope && !match.inherited ? '此位置已有同名子代理，请更换标识。'
    : id && !identifierFormat ? '用连字符连接 2 至 6 组小写字母或数字，最长 80 个字符。' : undefined;
  let note: string | undefined;
  if (scope === 'project' && data.agents.some(agent => agent.inherited)) {
    note = '建立当前项目的定义目录后，将不再发现上级目录的定义。';
  } else if (!issue && match) {
    note = scope === 'user' && match.source === 'project' ? '项目中的同名定义仍优先生效。' : '新定义将优先生效。';
  }
  return {
    target: identifierFormat ? `${folder.replace(/[\\/]$/, '')}/${id}.md` : folder,
    valid: identifierFormat && !issue, issue, note,
  };
}

/** 启停和覆盖不使用定义来源判断写入范围。 */
export function effectiveOverride(agent: AgentSettingsAgent, property: AgentOverrideProperty) {
  return property === 'model' ? agent.overrideModel : property === 'prewalk' ? agent.prewalkOverride : agent.advisorOverride;
}
