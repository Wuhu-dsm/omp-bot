/** 同一模型浮层切换等级与列表，调档状态按真实提供商及模型标识隔离。 */
import { Asterisk, Box, Check, ChevronLeft, ChevronRight, Sparkle } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { ModelSummary } from '../model';
import { modelKey, selectedOptions, type Choices } from '../model-options';
import { ModelControls, modelDetail } from './model-controls';
import { useWorkbench } from '../store';
import { cn } from '../lib/cn';
import { Down, Filter, Picker } from './picker';
import type { Menus } from './picker';
import {
  cpDetailClass,
  cpIconClass,
  cpLabelClass,
  cpListEmptyClass,
  cpMenuButtonClass,
  cpMenuLabelClass,
  cpModelPlanTagClass,
  cpNextIconClass,
  cpTickIconClass,
} from './composer.styles';
import {
  cpCurrentModelBtnClass,
  cpMiniIconBtnClass,
  cpModelIconClass,
  cpModelListClass,
  cpModelNavClass,
  cpModelRowBtnClass,
  cpModelsThemeClass,
  cpNoEffortClass,
  cpProvidersClass,
  cpProviderTabClass,
  cpProviderTagClass,
  cpSparkIconClass,
  cpStarIconClass,
} from './models.styles';

function Mark({ model }: { /** 真实模型摘要。 */ model: ModelSummary }) {
  const id = model.id.toLowerCase();
  if (id.includes('claude')) return <Asterisk className={cpSparkIconClass} aria-hidden="true" />;
  if (id.includes('gemini')) return <Sparkle className={cpStarIconClass} aria-hidden="true" />;
  return <Box className={cpModelIconClass} aria-hidden="true" />;
}

interface ModelPickerProps {
  /** 当前实际运行的模型摘要（计划模式内已解析为 @plan 或临时改选模型）。 */ model?: ModelSummary;
  /** 当前草稿保存的模型选择（含 @plan 角色默认思考等级）。 */ choices: Choices;
  /** 输入器的弹层状态。 */ menus: Menus;
  /** 当前是否正运行在自动切换的 @plan 临时模型上。 */ usingPlanRole?: boolean;
  /** 当前是否已在计划模式内手动临时改选模型。 */ manualPlanOverride?: boolean;
}

/** 先进入等级设置，由当前模型一行进入同锚点的模型目录。 */
export function ModelPicker({ model, choices, menus, usingPlanRole, manualPlanOverride }: ModelPickerProps) {
  const models = useWorkbench((state) => state.models);
  const loading = useWorkbench(state => state.loadingModels && !state.models.length);
  const placeholder = loading ? '正在读取模型' : models.length ? '请重新选择模型' : '无可用模型';
  const [list, showList] = useState(false);
  const current = useRef<HTMLButtonElement>(null);
  const focusCurrent = useRef(false);
  const id = model && modelKey(model);
  const options = model ? selectedOptions(model, choices) : {};
  const detail = model && modelDetail(model, options);
  const triggerLabel = model?.name ?? placeholder;
  const triggerHint = usingPlanRole && model
    ? `计划模式临时使用 @plan · ${model.provider}/${model.id}（可随时切换，退出或执行后自动还原原模型）`
    : manualPlanOverride && model
      ? `计划模式临时使用 ${model.provider} · ${model.name}（退出或执行后自动还原原模型）`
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
    kind="models" menus={menus} className={cn(cpModelsThemeClass, list && 'is-list')} onOpen={() => showList(false)}
    onEscape={(event) => { if (list) { event.preventDefault(); back(); } }}
    trigger={<>
      {model && <Mark model={model} />}<span className={cpLabelClass}>{triggerLabel}</span>
      {usingPlanRole && <span className={cpModelPlanTagClass}>计划</span>}
      {detail && <span className={cpDetailClass}>{detail}</span>}<Down />
    </>}>
    {close => <>{list ? <ModelList models={models} current={id} back={back} choose={(next) => {
      useWorkbench.getState().chooseModel(next);
      back();
    }} /> : model && id ? <>
      <button type="button" id="currentModel" className={cpCurrentModelBtnClass} ref={current} data-cp-autofocus={!model.efforts.length ? '' : undefined}
        title={`${model.provider} · ${model.name}`} aria-label={`切换模型，当前为 ${model.name}`} onClick={() => showList(true)}>
        <Mark model={model} /><span className={cpMenuLabelClass}>{model.name}</span><span className={cpProviderTagClass}>{model.provider}</span>
        <ChevronRight className={cpNextIconClass} aria-hidden="true" />
      </button>
      <ModelControls model={model} choices={choices} options={options} />
    </> : <>
      <p className={cpNoEffortClass}>没有可用的当前模型</p>
      {models.length > 0 && <button type="button" id="currentModel" className={cpCurrentModelBtnClass} onClick={() => showList(true)}>选择模型<ChevronRight className={cpNextIconClass} aria-hidden="true" /></button>}
    </>}
      <button type="button" id="manageProviders" className={cpMenuButtonClass} onClick={() => { close(); useWorkbench.getState().show('providers'); }}>
        管理供应商<ChevronRight className={cpNextIconClass} aria-hidden="true" />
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
    <div className={cpModelNavClass}>
      <button type="button" id="backToEffort" className={cpMiniIconBtnClass} aria-label="返回当前模型" title="返回当前模型" onClick={back}>
        <ChevronLeft className={cpIconClass} aria-hidden="true" />
      </button>
      <div className={cpProvidersClass} role="tablist" aria-label="模型提供商" ref={filters}>
        {['', ...providers].map((name, index) => <button key={name} type="button" role="tab" id={`provider-${index}`}
          className={cpProviderTabClass}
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
    <div className={cpModelListClass} role="tabpanel" id="modelList" aria-labelledby={`provider-${providerIndex}`} ref={panel}
      style={{ height: Math.min(324, Math.max(42, models.length * 36)) }}>
      {matches.length ? matches.map((model) => {
        const key = modelKey(model);
        return <button key={key} type="button" className={cpModelRowBtnClass} data-model={model.id} data-provider={model.provider}
          title={`${model.provider} · ${model.id}`} aria-pressed={current === key} onClick={() => choose(model)}>
          <Mark model={model} /><span className={cpMenuLabelClass}>{model.name}</span>
          {!provider && providers.length > 1 && <span className={cpProviderTagClass}>{model.provider}</span>}
          {current === key && <Check className={cpTickIconClass} aria-hidden="true" />}
        </button>;
      }) : <p className={cpListEmptyClass} role="status">没有匹配的模型</p>}
    </div>
  </>;
}
