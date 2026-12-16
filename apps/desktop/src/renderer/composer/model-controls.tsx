/** 自动与关闭是会话模式，只有固定档位参加滑杆排序。 */
import { RotateCcw } from 'lucide-react';
import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { Effort, ModelOptions, ModelSpeed, ModelSummary } from '@omp-bot/protocol';
import type { Choices } from '../model-options';
import { modelKey } from '../model-options';
import { useWorkbench } from '../store';
import './model-controls.css';

const levels = {
  off: '关闭', auto: '自动', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最大', persistent: '持续',
};
const modes = { off: '关闭', auto: '自动', manual: '手动' };
const speeds = { std: '标准', slow: '慢速', fast: '快速', ultrafast: '极速' };
const speedOrder: ModelSpeed[] = ['std', 'slow', 'fast', 'ultrafast'];

/** 工具栏和面板共用名称，极速回落时不在工具栏宣称已提至极速。 */
export function modelDetail(model: ModelSummary, options: ModelOptions) {
  const speed = options.modelSpeed ?? model.defaultSpeed;
  const effort = options.thinkingLevel;
  return [effort && levels[effort], speed && speed !== 'std' && speeds[speed === 'ultrafast' && model.ultrafastFallback ? 'fast' : speed]]
    .filter(Boolean).join(' · ');
}

interface ControlsProps {
  /** 已解析的模型能力。 */ model: ModelSummary;
  /** 按模型保存的草稿选择。 */ choices: Choices;
  /** 经当前目录校准的选择。 */ options: ModelOptions;
}

/** 切换模式保留手动位置；复位仅清除思考覆盖，不改变服务速度。 */
export function ModelControls({ model, choices, options }: ControlsProps) {
  const { efforts, defaultLevel } = model;
  const key = modelKey(model);
  const { thinkingLevel: level } = options;
  const speed = options.modelSpeed ?? model.defaultSpeed;
  const fixed = level !== 'auto' && level !== 'off' ? level : undefined;
  const remembered = choices[key]?.manual;
  const manual = remembered && efforts.includes(remembered) ? remembered
    : defaultLevel && defaultLevel !== 'auto' && defaultLevel !== 'off' ? defaultLevel : efforts[0];
  const update = (choice: Choices[string]) => useWorkbench.getState().edit({ choices: { ...choices, [key]: choice } });
  const change = (next: ModelOptions['thinkingLevel']) => update({
    ...options, thinkingLevel: next, manual: next === 'auto' || next === 'off' ? fixed ?? remembered : next,
  });
  return <>
    {model.reasoning ? <div className="cp-level">
      <div className="cp-level-head">
        <span id="effortTitle">思考模式</span>
        <div className="cp-segments" role="group" aria-labelledby="effortTitle">
          {(['off', 'auto', 'manual'] as const).map(value => {
            if (value === 'manual' && !manual) return null;
            const active = value === 'manual' ? !!fixed : level === value;
            return <button key={value} type="button" aria-pressed={active} data-mode={value}
              data-cp-autofocus={active && (!fixed || efforts.length < 2) ? '' : undefined}
              onClick={() => change(value === 'manual' ? manual : value)}>{modes[value]}</button>;
          })}
        </div>
        <button type="button" id="resetEffort" aria-label="恢复默认等级" title="恢复默认等级"
          disabled={level === defaultLevel} onClick={() => update({ modelSpeed: options.modelSpeed })}>
          <RotateCcw className="cp-icon" aria-hidden="true" />
        </button>
      </div>
      {fixed && (efforts.length > 1 ? <Rail efforts={efforts} level={fixed} change={change} />
        : <p className="cp-option-note">固定等级：{levels[fixed]}</p>)}
      {fixed && model.inferredEfforts && <p className="cp-option-note">档位由 omp 推断，提供商未明确声明。</p>}
      {fixed && model.partialEfforts && <p className="cp-option-note">部分档位未响应，暂时只显示已验证的档位。</p>}
      {level === 'off' && model.offUsesMinimum && <p className="cp-option-note">此模型无法完全关闭思考，omp 将请求最低档。</p>}
    </div> : <p className="cp-no-effort">当前模型不支持调整思考等级</p>}
    {model.speeds.length > 1 && <div className="cp-level">
      <div className="cp-level-head">
        <span id="speedTitle">响应速度</span>
        <div className="cp-segments" role="group" aria-labelledby="speedTitle">
          {speedOrder.filter(value => model.speeds.includes(value)).map(value =>
            <button type="button" key={value} data-speed={value} aria-pressed={value === speed}
              onClick={() => update({ ...choices[key], modelSpeed: value })}>{speeds[value]}</button>)}
        </div>
      </div>
      {model.ultrafastFallback && <p className="cp-option-note">此模型不支持极速，选择后按快速发送。</p>}
    </div>}
  </>;
}

interface RailProps {
  /** 至少两个固定档。 */ efforts: readonly Effort[];
  /** 当前手动档位。 */ level: Effort;
  /** 立即应用所选档位。 */ change(next: Effort): void;
}

function Rail({ efforts, level, change }: RailProps) {
  const slider = useRef<HTMLInputElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const index = efforts.indexOf(level);
  const flow = level === 'high' ? 1 : ['xhigh', 'max', 'persistent'].includes(level) ? 1.5 : 0;
  useLayoutEffect(() => {
    if (!flow) return;
    for (const animation of track.current?.getAnimations({ subtree: true }) ?? []) {
      if (animation instanceof CSSAnimation && animation.animationName === 'cp-flow') animation.updatePlaybackRate(flow);
    }
  }, [flow]);
  return <div className="cp-scale">
    <div ref={track} className={`cp-track${flow ? ' has-flow' : ''}`} aria-hidden="true"
      style={{ '--ratio': index / (efforts.length - 1) } as CSSProperties}>
      <div className="cp-fill" /><div className="cp-points">{efforts.map((key, i) =>
        <i key={key} className={i < index ? 'filled' : undefined} />)}</div>
      <div className="cp-knob" />
    </div>
    <input id="effortSlider" ref={slider} type="range" min={0} max={efforts.length - 1} step={1}
      aria-label="思考等级" aria-valuetext={levels[level]} value={index} data-cp-autofocus
      onChange={event => change(efforts[event.currentTarget.valueAsNumber]!)} />
    <div className="cp-stops">{efforts.map(key => <button type="button" key={key} tabIndex={-1}
      data-level={key} aria-pressed={key === level} onClick={() => {
        change(key);
        slider.current?.focus({ preventScroll: true });
      }}>{levels[key]}</button>)}</div>
  </div>;
}
