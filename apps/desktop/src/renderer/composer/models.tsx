/** 同一模型浮层切换等级与列表，调档状态按真实提供商及模型标识隔离。 */
import { Asterisk, Box, Check, ChevronLeft, ChevronRight, RotateCcw, Sparkle } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Draft, Level, ModelSummary } from '../model';
import { useWorkbench } from '../store';
import { Down, Filter, Picker } from './picker';
import type { Menus } from './picker';

const levels = ['low', 'medium', 'high', 'xhigh'] as const;
const names = ['低', '中', '高', '极高'];
const defaultLevel = 'medium';
const keyFor = (model: ModelSummary) => `${model.provider}/${model.id}`;

function Mark({ model }: { /** 真实模型摘要。 */ model: ModelSummary }) {
  const id = model.id.toLowerCase();
  if (id.includes('claude')) return <Asterisk className="cp-icon cp-spark" aria-hidden="true" />;
  if (id.includes('gemini')) return <Sparkle className="cp-icon cp-star" aria-hidden="true" />;
  return <Box className="cp-icon cp-model" aria-hidden="true" />;
}

interface ModelPickerProps {
  /** 已选择或默认的真实模型。 */ model?: ModelSummary;
  /** 当前草稿保存的推理等级。 */ remembered: Draft['levels'];
  /** 输入器的弹层状态。 */ menus: Menus;
}

/** 先进入等级设置，由当前模型一行进入同锚点的模型目录。 */
export function ModelPicker({ model, remembered, menus }: ModelPickerProps) {
  const models = useWorkbench((state) => state.models);
  const [list, showList] = useState(false);
  const current = useRef<HTMLButtonElement>(null);
  const focusCurrent = useRef(false);
  const id = model && keyFor(model);
  const level = id ? (remembered[id] ?? defaultLevel) : defaultLevel;
  const index = levels.indexOf(level);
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
  return <Picker id="modelTrigger" label="选择模型与思考等级" hint={model ? `${model.provider} · ${model.name}` : '尚无可用模型'}
    kind="models" menus={menus} className={list ? 'is-list' : undefined} onOpen={() => showList(false)}
    onEscape={(event) => { if (list) { event.preventDefault(); back(); } }}
    trigger={<>
      {model && <Mark model={model} />}<span className="cp-label">{model?.name ?? '无可用模型'}</span>
      {model?.reasoning && <span className="cp-detail">{names[index]}</span>}<Down />
    </>}>
    {() => list ? <ModelList models={models} current={id} back={back} choose={(next) => {
      useWorkbench.getState().edit({ model: next });
      back();
    }} /> : model && id ? <>
      <button type="button" id="currentModel" ref={current} data-cp-autofocus={!model.reasoning ? '' : undefined}
        title={`${model.provider} · ${model.name}`} aria-label={`切换模型，当前为 ${model.name}`} onClick={() => showList(true)}>
        <Mark model={model} /><span className="cp-label">{model.name}</span><span className="cp-provider">{model.provider}</span>
        <ChevronRight className="cp-icon cp-next" aria-hidden="true" />
      </button>
      {model.reasoning ? <Effort index={index} change={(next) => useWorkbench.getState().edit({ levels: { ...remembered, [id]: next } })} /> :
        <p className="cp-no-effort">当前模型不支持调整思考等级</p>}
    </> : <>
      <p className="cp-no-effort">没有可用的当前模型</p>
      {models.length > 0 && <button type="button" id="currentModel" onClick={() => showList(true)}>选择模型<ChevronRight className="cp-icon cp-next" aria-hidden="true" /></button>}
    </>}
  </Picker>;
}

function Effort({ index, change }: { /** 当前等级序号。 */ index: number; /** 更新等级。 */ change(next: Level): void }) {
  const slider = useRef<HTMLInputElement>(null);
  const track = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (index < 2) return;
    for (const animation of track.current?.getAnimations({ subtree: true }) ?? []) {
      if (animation instanceof CSSAnimation && animation.animationName === 'cp-flow') animation.updatePlaybackRate(index === 3 ? 1.5 : 1);
    }
  }, [index]);
  const select = (next: Level) => {
    change(next);
    slider.current?.focus({ preventScroll: true });
  };
  return <div className="cp-level">
    <div className="cp-level-head"><span id="effortTitle">思考等级</span>
      <button type="button" id="resetEffort" aria-label="恢复默认等级" title="恢复默认等级"
        disabled={levels[index] === defaultLevel} onClick={() => select(defaultLevel)}><RotateCcw className="cp-icon" aria-hidden="true" /></button>
    </div>
    <div className="cp-scale">
      <div ref={track} className={`cp-track${index >= 2 ? ' has-flow' : ''}`} aria-hidden="true"
        style={{ '--ratio': index / (levels.length - 1) } as CSSProperties}>
        <div className="cp-fill" /><div className="cp-points">{levels.map((key, i) => <i key={key} className={i < index ? 'filled' : undefined} />)}</div>
        <div className="cp-knob" />
      </div>
      <input id="effortSlider" ref={slider} type="range" min={0} max={levels.length - 1} step={1}
        aria-labelledby="effortTitle" aria-valuetext={names[index]} value={index} data-cp-autofocus
        onChange={(event) => change(levels[event.currentTarget.valueAsNumber]!)} />
      <div className="cp-stops">{levels.map((key, i) => <button type="button" key={key} tabIndex={-1}
        data-level={i} aria-pressed={i === index} onClick={() => select(key)}>{names[i]}</button>)}</div>
    </div>
  </div>;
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
        const key = keyFor(model);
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
