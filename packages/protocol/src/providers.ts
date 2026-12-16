/** 供应商配置面：只允许白名单展示字段，不能序列化原生凭据或模型对象。 */
import type { ModelSummary } from './models.ts';

export interface ProviderLogin {
  /** SDK 登录入口。 */ id: string;
  /** 存储及模型目录目标。 */ target: string;
  /** 原生名称。 */ name: string;
  /** 接入方式的中文说明。 */ method: string;
  /** 内置或插件来源。 */ source: string;
  /** 暂不可用的中文原因。 */ unavailable?: string;
}
export interface ProviderBrand {
  /** 品牌标题。 */ title: string;
  /** 本地品牌标识、图标名或 PNG 缩略图数据地址。 */ icon?: string;
  /** 原生顺序的接入方式。 */ entries: ProviderLogin[];
}
export interface ConfiguredProvider {
  /** 实际供应商。 */ id: string;
  /** 已解析的头像，不含文件路径或远程地址。 */ icon?: string;
  /** 显示名称。 */ name: string;
  /** 可叠加的中文来源。 */ sources: string[];
  /** 是否具有可用模型，不表示已实测。 */ available: boolean;
}
export interface ProviderAccount {
  /** SDK 的凭据标识。 */ credentialId: number;
  /** 已脱敏的名称。 */ label: string;
  /** 支持尝试远端注销。 */ remote: boolean;
}
export interface ProviderModel {
  /** 原生模型标识。 */ id: string;
  /** 显示名称。 */ name: string;
  /** 中文类型。 */ type: string;
  /** 在完整可用集合中。 */ available: boolean;
}
export interface ProviderDetail {
  /** 实际供应商。 */ id: string;
  /** 受管账号。 */ accounts: ProviderAccount[];
  /** 所有模型类型。 */ models: ProviderModel[];
  /** 目录状态。 */ state: 'ready' | 'cached' | 'unauthorized' | 'pending' | 'failed' | 'empty';
}
export interface ProviderCatalog {
  /** 原生配置根。 */ agentDir: string;
  /** 全部可见品牌。 */ brands: ProviderBrand[];
  /** 已配置的目标。 */ configured: ConfiguredProvider[];
  /** 仅可供输入器选择的对话模型。 */ models: ModelSummary[];
  /** 候选文件仅供展示及主进程核对。 */ plugins: { /** 规范化路径。 */ path: string; /** 本次已授权。 */ trusted: boolean }[];
  /** 安全的中文配置异常。 */ warning?: string;
}
export interface ProviderQuestion {
  /** 单次答复凭证。 */ id: string;
  /** 中文提问。 */ label: string;
  /** 允许提交空值。 */ optional?: boolean;
  /** 原生动态选项，回传值不翻译。 */ choices?: { /** 中文说明。 */ label: string; /** 原始值。 */ value: string }[];
}
export interface ProviderStep {
  /** 本次交互的操作标识。 */ operation: string;
  /** 当前状态说明。 */ message: string;
  /** 设备授权码，仅短时显示。 */ code?: string;
  /** 可在主进程打开或复制。 */ link?: boolean;
  /** 等待用户答复。 */ question?: ProviderQuestion;
  /** 登录结束时是否已保存。 */ result?: 'saved' | 'unsaved' | 'accessOff' | 'refreshFailed' | 'failed' | 'cancelled';
  /** 实际存储目标。 */ target?: string;
}
/** 链接不下发到渲染器。 */
export interface PrivateProviderStep extends ProviderStep {
  /** SDK 提供的可复制链接。 */ url?: string;
  /** SDK 提供的浏览器入口。 */ launchUrl?: string;
}
export interface ProviderLogout {
  /** 本地账号实际消失。 */ removed: boolean;
  /** 尝试过远程注销但失败。 */ remoteFailed: boolean;
  /** 其他认证来源仍有效。 */ remaining: boolean;
}
/** 设置上下文仅引用已登记的目录、标签或冷会话。 */
export interface ProviderScope {
  /** 项目目录，无项目为空。 */ cwd: string;
  /** 已注册的标签。 */ tabId?: string;
  /** 已索引的会话。 */ sessionPath?: string;
}
export interface ProviderApi {
  /** 重读离线配置。 */ catalog(scope: ProviderScope): Promise<ProviderCatalog>;
  /** 获取单个目标的全部模型。 */ detail(scope: ProviderScope, id: string): Promise<ProviderDetail>;
  /** 重新加载并联网发现目标。 */ refresh(scope: ProviderScope, id?: string): Promise<ProviderCatalog>;
  /** 开始登录，返回首个状态。 */ login(scope: ProviderScope, id: string, operation: string): Promise<ProviderStep>;
  /** 等待下一状态。 */ next(operation: string): Promise<ProviderStep>;
  /** 仅回传当前问题。 */ answer(operation: string, question: string, value: string): Promise<void>;
  /** 使用当前原生链接。 */ link(operation: string, action: 'open' | 'copy'): Promise<void>;
  /** 终止本次交互。 */ cancel(operation: string): Promise<void>;
  /** 按凭据编号移除。 */ logout(scope: ProviderScope, id: string, credentialId: number, remote: boolean): Promise<ProviderLogout>;
  /** 主进程确认候选文件后变更信任。 */ trust(scope: ProviderScope, path: string, enabled: boolean): Promise<ProviderCatalog>;
  /** 释放配置进程。 */ close(scope: ProviderScope): Promise<void>;
  /** 同配置目录发生变更。 */ onChange(cb: (version: number) => void): () => void;
}
