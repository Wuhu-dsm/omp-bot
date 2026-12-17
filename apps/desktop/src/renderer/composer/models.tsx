/** 同一模型浮层切换等级与列表，调档状态按真实提供商及模型标识隔离。 */
import { Asterisk, Box, Check, ChevronLeft, ChevronRight, Sparkle } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { PlanModeSnapshot } from '@omp-bot/protocol';
import type { ModelSummary } from '../model';
import { modelKey, selectedOptions, type Choices } from '../model-options';
import { ModelControls, modelDetail } from './model-controls';
import { useWorkbench } from '../store';
import { Down, Filter, Picker } from './picker';
import type { Menus } from './picker';

function Mark({ model }: { /** 真实模型摘要。 */ model: ModelSummary }) {
  const id = model.id.toLowerCase();
  if (id.includes('claude')) return <Asterisk className="cp-icon cp-spark" aria-hidden="true" />;
  if (id.includes('gemini')) return <Sparkle className="cp-icon cp-star" aria-hidden="true" />;
  return <Box className="cp-icon cp-model" aria-hidden="true" />;
}

interface ModelPickerProps {
  /** 已选择或默认的真实模型。 */ model?: ModelSummary;
  /** 当前草稿保存的模型选择。 */ choices: Choices;
  /** 输入器的弹层状态。 */ menus: Menus;
  /** 若当前运行在 @plan 临时模型上，展示轻量标识。 */ plan?: PlanModeSnapshot;
}

/** 先进入等级设置，由当前模型一行进入同锚点的模型目录。 */
export function ModelPicker({ model, choices, menus, plan }: ModelPickerProps) {
  const models = useWorkbench((state) => state.models);
  const loading = useWorkbench(state => state.loadingModels && !state.models.length);
  const placeholder = loading ? '正在读取模型' : models.length ? '请重新选择模型' : '无可用模型';
  const [list, showList] = useState(false);
  const current = useRef<HTMLButtonElement>(null);
  const focusCurrent = useRef(false);
  const id = model && modelKey(model);
  const options = model ? selectedOptions(model, choices) : {};
  const detail = model && modelDetail(model, options);
  const tempPlanModel = plan?.planModelActive && plan.planModel ? plan.planModel : undefined;
  const triggerLabel = tempPlanModel ? (tempPlanModel.modelName || tempPlanModel.modelId) : (model?.name ?? placeholder);
  const triggerHint = tempPlanModel
    ? `计划模式临时使用 @plan · ${tempPlanModel.provider}/${tempPlanModel.modelId}（退出或执行后自动还原原模型）`
    : (model ? `${model.provider} · ${model.name}` : placeholder);
  useLayoutEffect(() => {
    if (!list && focusCurrent.current) {
      focusCurrent.current = false;
      current.current?.focus({ preventScroll: true });
    }
  }, [list]);
  const back = () => {
    focusCurrent.current = true;
    showList(false);
  };
  return <Picker id="modelTrigger" label="选择模型与思考等级" hint={triggerHint}
    triggerProps={{ disabled: loading }}
    kind="models" menus={menus} className={list ? 'is-list' : undefined} onOpen={() => showList(false)}
    onEscape={(event) => { if (list) { event.preventDefault(); back(); } }}
    trigger={<>
      {model && <Mark model={model} />}<span className="cp-label">{triggerLabel}</span>
      {tempPlanModel ? <span className="cp-model-plan-tag">计划</span> : detail && <span className="cp-detail">{detail}</span>}<Down />
    </>}>
    {close => <>{list ? <ModelList models={models} current={id} back={back} choose={(next) => {
      useWorkbench.getState().chooseModel(next);
      back();
    }} /> : model && id ? <>
      <button type="button" id="currentModel" ref={current} data-cp-autofocus={!model.efforts.length ? '' : undefined}
        title={`${model.provider} · ${model.name}`} aria-label={`切换模型，当前为 ${model.name}`} onClick={() => showList(true)}>
        <Mark model={model} /><span className="cp-label">{model.name}</span><span className="cp-provider">{model.provider}</span>
        <ChevronRight className="cp-icon cp-next" aria-hidden="true" />
      </button>
      <ModelControls model={model} choices={choices} options={options} />
    </> : <>
      <p className="cp-no-effort">没有可用的当前模型</p>
      {models.length > 0 && <button type="button" id="currentModel" onClick={() => showList(true)}>选择模型<ChevronRight className="cp-icon cp-next" aria-hidden="true" /></button>}
    </>}
      <button type="button" id="manageProviders" onClick={() => { close(); useWorkbench.getState().show('providers'); }}>
        管理供应商<ChevronRight className="cp-icon cp-next" aria-hidden="true" />
      </button>
    </>}
  </Picker>;
}

interface ListProps {
  /** 可用模型目录。 */ models: ModelSummary[];
  /** 已应用模型的组合键。 */ current?: string;
  /** 返回等级面板，不改变选择。 */ back(): void;
  /** 立即应用点选的真实模型。 */ choose(model: ModelSummary): void;
}

function ModelList({ models, current, back, choose }: ListProps) {
  const providers = [...new Set(models.map((model) => model.provider))];
  const [provider, setProvider] = useState('');
  const [search, setSearch] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const filters = useRef<HTMLDivElement>(null);
  const providerIndex = Math.max(0, providers.indexOf(provider) + 1);
  useLayoutEffect(() => {
    const panelRoot = panel.current;
    const searchInput = panelRoot?.previousElementSibling?.querySelector('input');
    if (searchInput instanceof HTMLInputElement) searchInput.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
  }, [provider, search]);
  const term = search.trim().toLowerCase();
  const matches = models.filter((model) => (!provider || provider === model.provider) &&
    `${model.provider} ${model.name} ${model.id}`.toLowerCase().includes(term));
  return <>
    <div className="cp-model-nav">
      <button type="button" id="backToEffort" aria-label="返回当前模型" title="返回当前模型" onClick={back}>
        <ChevronLeft className="cp-icon" aria-hidden="true" />
      </button>
      <div className="cp-providers" role="tablist" aria-label="模型提供商" ref={filters}>
        {['', ...providers].map((name, index) => <button key={name} type="button" role="tab" id={`provider-${index}`}
          title={name || '全部'} aria-controls="modelList" aria-selected={providerIndex === index} tabIndex={providerIndex === index ? 0 : -1}
          onClick={() => setProvider(name)} onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            const count = providers.length + 1;
            let next: number;
            switch (event.key) {
              case 'ArrowLeft': next = (index - 1 + count) % count; break;
              case 'ArrowRight': next = (index + 1) % count; break;
              case 'Home': next = 0; break;
              case 'End': next = count - 1; break;
              default: return;
            }
            event.preventDefault();
            setProvider(next ? providers[next - 1]! : '');
            const tab = filters.current?.querySelector<HTMLButtonElement>(`#provider-${next}`);
            tab?.focus({ preventScroll: true });
            tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }}>{name || '全部'}</button>)}
      </div>
    </div>
    <Filter id="modelSearch" label="搜索模型或提供商" value={search} set={setSearch} />
    <div className="cp-list" role="tabpanel" id="modelList" aria-labelledby={`provider-${providerIndex}`} ref={panel}
      style={{ height: Math.min(324, Math.max(42, models.length * 36)) }}>
      {matches.length ? matches.map((model) => {
        const key = modelKey(model);
        return <button key={key} type="button" data-model={model.id} data-provider={model.provider}
          title={`${model.provider} · ${model.id}`} aria-pressed={current === key} onClick={() => choose(model)}>
          <Mark model={model} /><span className="cp-label">{model.name}</span>
          {!provider && providers.length > 1 && <span className="cp-provider">{model.provider}</span>}
          {current === key && <Check className="cp-icon cp-tick" aria-hidden="true" />}
        </button>;
      }) : <p role="status">没有匹配的模型</p>}
    </div>
  </>;
}
