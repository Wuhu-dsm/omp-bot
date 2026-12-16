/** 主会话的推理选择；自动不是模型的固定档位。 */
export type Effort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'persistent';
/** 模型选择器的原生速度后缀，不等同于供应商请求字段。 */
export type ModelSpeed = 'std' | 'slow' | 'fast' | 'ultrafast';

/** 只跨进程传递用户选择，不携带模型配置或密钥。 */
export interface ModelOptions {
  /** 关闭、逐轮自动或模型支持的固定档。 */
  thinkingLevel?: 'off' | 'auto' | Effort;
  /** 仅显式选择时覆盖该模型族的服务等级。 */
  modelSpeed?: ModelSpeed;
}

/** 可用对话模型的公开摘要。冷目录和 session.list_models 同构。 */
export interface ModelSummary {
  /** 模型所属供应商 ID。 */
  provider: string;
  /** 模型唯一标识符。 */
  id: string;
  /** 面向展示的模型名称。 */
  name: string;
  /** 原生选择器是否允许关闭或自动推理。 */
  reasoning: boolean;
  /** 固定档位，保持模型声明的顺序，允许为空。 */
  efforts: readonly Effort[];
  /** 当前设置和模型共同决定的新会话选择。 */
  defaultLevel?: ModelOptions['thinkingLevel'];
  /** 能力由原生目录推断，供应商未明确声明。 */
  inferredEfforts?: boolean;
  /** 仅部分探测已完成，本次列出临时有效的档位。 */
  partialEfforts?: boolean;
  /** 关闭思考时原生请求仍须指定最低档。 */
  offUsesMinimum?: boolean;
  /** 可用的速度选择，含可回落的原生选项。 */
  speeds: readonly ModelSpeed[];
  /** 未指定速度时原生配置对应的选项。 */
  defaultSpeed?: ModelSpeed;
  /** 极速选择只会请求快速服务。 */
  ultrafastFallback?: boolean;
  /** 模型上下文窗口大小（词元数）。 */
  contextWindow: number;
}
