import type { ModelSummary } from './models.ts';

/** 桌面独立展示和管理的原生模型角色。 */
export type AgentModelRole = string;
/** 可逐项恢复的子代理全局覆盖。 */
export type AgentOverrideProperty = 'model' | 'prewalk' | 'advisor';
/** 原生自定义定义的保存位置。 */
export type AgentDefinitionScope = 'project' | 'user';

/** 新建定义的手填值与生成草稿共用的字段。 */
export interface AgentSettingsDraft {
  /** 新定义的标识，不包含路径。 */
  identifier: string;
  /** 主代理应使用此定义的场景。 */
  whenToUse: string;
  /** 新定义的系统提示词。 */
  systemPrompt: string;
}

/** 可编辑定义的展示信息和写入冲突凭证。 */
export interface AgentSettingsDefinition {
  /** 与所选原文件及内容绑定的不透明版本。 */
  revision: string;
  /** 原生定义的只读展示路径，不能作为写入参数。 */
  path: string;
  /** 删除后可能生效的同名定义来源。 */
  fallback?: 'user' | 'bundled';
}

/** 经过 SDK 解析的当前生效定义与覆盖。 */
export interface AgentSettingsAgent {
  /** 原生定义标识。 */
  name: string;
  /** 适用场景。 */
  description: string;
  /** 原始系统提示词。 */
  systemPrompt?: string;
  /** 获选定义的来源，不等于授权。 */
  source: AgentDefinitionScope | 'bundled';
  /** 项目定义来自最近祖先目录，只能发现，不能在当前项目编辑或删除。 */
  inherited?: true;
  /** 可展示的原生定义文件路径。 */
  filePath?: string;
  /** 定义声明的工具，不等于权限。 */
  tools?: readonly string[];
  /** 当前生效的禁用状态。 */
  disabled: boolean;
  /** 定义声明的模型选择表达式。 */
  model?: readonly string[];
  /** 定义声明的原生思考档位。 */
  thinkingLevel?: string;
  /** 生效的模型覆盖。 */
  overrideModel?: string;
  /** 生效的预研覆盖。 */
  prewalkOverride?: string;
  /** 生效的顾问覆盖。 */
  advisorOverride?: string;
  /** 仅列出此代理已经写入全局层的覆盖，不含项目配置。 */
  globalOverrides?: Partial<Record<AgentOverrideProperty, string>>;
  /** 此代理是否在全局层禁用；实际状态仍由 SDK 解析。 */
  globalDisabled?: boolean;
  /** 生效的原生模型选择表达式顺序。 */
  patterns: readonly string[];
  /** 没有单项模型覆盖时的原生默认表达式。 */
  defaultPatterns: readonly string[];
  /** 解析后可展示的模型与可选档位。 */
  resolved?: string;
  /** 预研生效的选择表达式。 */
  prewalk?: string;
  /** 顾问生效的选择表达式。 */
  advisor?: string;
  /** 仅可安全编辑和删除的自定义定义提供此信息。 */
  definition?: AgentSettingsDefinition;
}

/** 模型角色的两层绑定及 SDK 的实际解析结果。 */
export interface AgentSettingsRole {
  /** 角色标识，不含 @ 前缀。 */
  id: AgentModelRole;
  /** 专用角色不用于子代理对话。 */
  kindOnly?: boolean;
  /** 全局绑定表达式。 */
  global?: string;
  /** 当前项目绑定表达式。 */
  project?: string;
  /** 当前绑定的生效层级。 */
  source: 'global' | 'project' | 'default';
  /** 此角色可绑定的供应商/模型键。 */
  allowedModels: string[];
  /** 解析后的原生模型选择，可能含档位。 */
  resolved?: string;
}

/** 冷读或写入回读的可展示结果，不包含模型配置和认证材料。 */
export interface AgentSettingsSnapshot {
  /** SDK 实际发现的生效代理。 */
  agents: AgentSettingsAgent[];
  /** 离线注册表中可用的模型。 */
  models: (ModelSummary & { /** 只用于角色绑定的非对话模型。 */ roleOnly?: boolean })[];
  /** 模型角色绑定及回退值。 */
  roles: AgentSettingsRole[];
  /** 新建项目代理的原生目录，仅供展示。 */
  projectAgentsPath: string;
  /** 新建全局代理的原生目录，仅供展示。 */
  userAgentsPath: string;
  /** 保存成功但存在覆盖、回退等情况时的说明。 */
  notice?: string;
}

type DefinitionTarget = {
  /** 用户确认操作的代理标识。 */
  name: string;
  /** 用户确认操作的定义来源。 */
  scope: AgentDefinitionScope;
  /** 自快照取得且未发生外部变更的版本。 */
  revision: string;
};

/** 由宿主交给冷 Worker 的受限操作，不含目录或任意配置键。 */
export type AgentSettingsChange =
  | { /** 重新发现并读取当前配置。 */ type: 'read' }
  | { /** 仅生成草稿，不保存。 */ type: 'generate'; /** 用户输入的职责描述。 */ description: string }
  | ({ /** 新建定义。 */ type: 'create'; /** 保存位置。 */ scope: AgentDefinitionScope } & AgentSettingsDraft)
  | ({ /** 编辑已获选的定义。 */ type: 'edit'; /** 更新后的适用场景。 */ whenToUse: string;
      /** 更新后的系统提示词。 */ systemPrompt: string } & DefinitionTarget)
  | ({ /** 删除已获选的定义。 */ type: 'delete' } & DefinitionTarget)
  | { /** 更新代理启用状态。 */ type: 'toggle'; /** 代理标识。 */ name: string;
      /** 是否禁用。 */ disabled: boolean }
  | { /** 修改一项全局覆盖。 */ type: 'override'; /** 代理标识。 */ name: string;
      /** 要修改的覆盖项。 */ property: AgentOverrideProperty; /** 原生表达式，空值表示清除。 */ value: string | null }
  | { /** 修改一层角色绑定。 */ type: 'role'; /** 角色标识。 */ role: AgentModelRole;
      /** 写入层。 */ scope: 'global' | 'project'; /** 可用模型的供应商/标识，空值表示清除。 */ value: string | null };

/** 草稿独立返回；其他操作返回回读后的设置。 */
export type AgentSettingsResult = AgentSettingsSnapshot | { /** 待用户复核的生成草稿。 */ draft: AgentSettingsDraft };

/** 单次冷 Worker 标准输出，仅返回公开的设置或可展示的错误。 */
export type AgentSettingsReply =
  | { /** 操作有可展示结果。 */ ok: true; /** 实际回读结果或草稿。 */ result: AgentSettingsResult }
  | { /** 操作未能确认完成。 */ ok: false; /** 用户可读的中文原因，不含凭据或堆栈。 */ error: string };
