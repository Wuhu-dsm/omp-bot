/** 供应商配置面：只允许白名单展示字段，不能序列化原生凭据或模型对象。 */
import type { OfflineCatalog } from './magic.ts';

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
  /** 原生认证存储中有该目标的账号，不把环境变量或发现结果算作登录。 */ signedIn?: boolean;
  /** 是否具有可用模型，不表示已实测。 */ available: boolean;
}
export interface ProviderAccount {
  /** SDK 的凭据标识。 */ credentialId: number;
  /** 已脱敏的名称。 */ label: string;
  /** 支持尝试远端注销。 */ remote: boolean;
  /** 已解析的套餐名称（脱敏）。 */ plan?: string;
  /** 当前是否为该供应商的全局默认优先账号。 */ preferred?: boolean;
  /** 该账号是否支持在多账号下设为全局优先。 */ switchable?: boolean;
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
export interface ProviderCatalog extends OfflineCatalog {
  /** 原生配置根。 */ agentDir: string;
  /** 全部可见品牌。 */ brands: ProviderBrand[];
  /** 已配置的目标。 */ configured: ConfiguredProvider[];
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
/** 原生额度的一行，不含上游作用域标识或原始响应。 */
export interface ProviderUsageLimit {
  /** 额度名称，包含适用的周期。 */ label: string;
  /** 已用比例，以 0–100 表示。 */ usedPercent?: number;
  /** 剩余比例，以 0–100 表示。 */ remainingPercent?: number;
  /** 已用数量。 */ used?: number;
  /** 剩余数量或余额。 */ remaining?: number;
  /** 数量上限。 */ limit?: number;
  /** 已本地化的数量单位。 */ unit?: string;
  /** 额度重置时间，Unix 毫秒。 */ resetsAt?: number;
  /** 滚动额度下次恢复时间，Unix 毫秒。 */ restoresAt?: number;
  /** 原生额度到期时间，Unix 毫秒。 */ expiresAt?: number;
  /** 模型或路由共享同一份额度。 */ shared?: boolean;
  /** 模型消费构成，不是独立额度。 */
  shares?: { /** 原生模型标识。 */ modelId: string; /** 占已用量的比例，0–100。 */ usedPercent: number }[];
}

/** 供应商额度快照；账号仅用供应商内序号和可展示的套餐名称区分。 */
export interface ProviderUsage {
  /** 原生供应商标识。 */ id: string;
  /** 本地品牌名称。 */ name: string;
  /** 本地品牌标识、图标名或 PNG 缩略图。 */ icon?: string;
  /** 该供应商已报告用量的账号。 */
  accounts: {
    /** 匹配到的本地受管凭据编号，仅用于触发切换。 */ credentialId?: number;
    /** 脱敏展示名称。 */ label: string;
    /** 当前是否为该供应商的全局默认优先账号。 */ preferred?: boolean;
    /** 该账号是否支持直接在此切换为全局优先。 */ switchable?: boolean;
    /** 原生报告时间，Unix 毫秒。 */ updatedAt: number;
    /** 全部原生额度。 */ limits: ProviderUsageLimit[];
    /** 原生保存的重置次数，仅展示；不包含兑换标识。 */
    resets?: {
      /** 已存次数。 */ available: number;
      /** 当前可用次数。 */ redeemable?: number;
      /** 最临近到期时间，Unix 毫秒。 */ expiresAt?: number;
      /** 冷却结束时间，Unix 毫秒。 */ restoresAt?: number;
    };
  }[];
}

/** 同一工作区、同一凭据版本的只读用量。 */
export interface ProviderUsageSnapshot {
  /** 如实有用量的供应商。 */ providers: ProviderUsage[];
  /** 原生后台刷新间隔；关闭时为 null。 */ intervalMs: number | null;
  /** 仅在已知获取失败时标记；缺少报告不等于失败。 */ status?: 'failed';
}

export interface ProviderApi {
  /** 重读离线配置。 */ catalog(scope: ProviderScope): Promise<ProviderCatalog>;
  /** 读取原生额度；显式刷新按原生约束尝试联网。 */ usage(scope: ProviderScope, refresh?: boolean): Promise<ProviderUsageSnapshot>;
  /** 获取单个目标的全部模型。 */ detail(scope: ProviderScope, id: string): Promise<ProviderDetail>;
  /** 重新加载并联网发现目标。 */ refresh(scope: ProviderScope, id?: string): Promise<ProviderCatalog>;
  /** 开始登录，返回首个状态。 */ login(scope: ProviderScope, id: string, operation: string): Promise<ProviderStep>;
  /** 等待下一状态。 */ next(operation: string): Promise<ProviderStep>;
  /** 仅回传当前问题。 */ answer(operation: string, question: string, value: string): Promise<void>;
  /** 使用当前原生链接。 */ link(operation: string, action: 'open' | 'copy'): Promise<void>;
  /** 终止本次交互。 */ cancel(operation: string): Promise<void>;
  /** 按凭据编号移除。 */ logout(scope: ProviderScope, id: string, credentialId: number, remote: boolean): Promise<ProviderLogout>;
  /** 设置或取消该供应商的全局默认优先账号（传 null 恢复自动排序）。 */
  prefer(scope: ProviderScope, id: string, credentialId: number | null): Promise<void>;
  /** 主进程确认候选文件后变更信任。 */ trust(scope: ProviderScope, path: string, enabled: boolean): Promise<ProviderCatalog>;
  /** 释放配置进程。 */ close(scope: ProviderScope): Promise<void>;
  /** 同配置目录发生变更。 */ onChange(cb: (version: number) => void): () => void;
}
