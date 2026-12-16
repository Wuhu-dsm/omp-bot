/** 目录可能在首条发送或重开后变化。显示和投递必须采用相同的选择规则。 */
import type { Effort, ModelOptions, ModelSummary, RecordedTurn } from '@omp-bot/protocol';

/** 实际派发和派发前的审批共用思考档位名称。 */
export const effortLabels = new Map(Object.entries({
  off: '关闭', auto: '自动', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最大', persistent: '持续',
}));

type Identity = Pick<ModelSummary, 'provider' | 'id'>;
/** 手动档独立于临时的关闭和自动模式，不随面板卸载丢失。 */
export type Choices = Record<string, ModelOptions & { /** 上次手动选择的固定档。 */ manual?: Effort }>;

/** ID 可能自带提供商路径，不能用斜线切分。 */
export function modelKey({ provider, id }: Identity) {
  return JSON.stringify([provider, id]);
}

/** 同一身份优先使用刷新后的摘要；不替用户切换到无关模型。 */
export function currentModel(models: ModelSummary[], model?: ModelSummary) {
  return model && models.find(m => m.id === model.id && m.provider === model.provider);
}

/** 历史只记选择，不复制模型目录；同一模型的后一次选择覆盖前一次。 */
export function choicesFromHistory(entries: readonly { /** 桌面执行记录。 */ recording?: RecordedTurn }[]): Choices {
  const choices: Choices = {};
  for (const entry of entries) {
    const selection = entry.recording?.selection;
    if (!selection) continue;
    const { thinkingLevel, modelSpeed } = selection;
    choices[modelKey(selection)] = { thinkingLevel, modelSpeed };
  }
  return choices;
}

/** 已下架的选项回到模型默认。未选速度时保留 SDK 原生服务配置。 */
export function selectedOptions(model: ModelSummary, choices: Choices): ModelOptions {
  const choice = choices[modelKey(model)];
  const level = choice?.thinkingLevel;
  const options: ModelOptions = {};
  if (model.efforts.length) {
    const allowed = level === 'off' ? model.supportsOff : level === 'auto' || (level && model.efforts.includes(level));
    options.thinkingLevel = allowed ? level : model.defaultLevel;
  }
  if (choice?.modelSpeed && model.speeds.includes(choice.modelSpeed)) options.modelSpeed = choice.modelSpeed;
  return options;
}
