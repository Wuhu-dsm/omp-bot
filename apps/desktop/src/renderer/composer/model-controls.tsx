/** 自动与关闭是会话模式，只有固定档位参加滑杆排序。 */
import { RotateCcw } from 'lucide-react';
import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { Effort, ModelOptions, ModelSpeed, ModelSummary } from '@omp-bot/protocol';
import type { Choices } from '../model-options';
import { modelKey } from '../model-options';
import { useWorkbench } from '../store';
import { cn } from '../lib/cn';
import { cpIconClass } from './composer.styles';
import {
  cpEffortSliderClass,
  cpFillClass,
  cpFillFlowClass,
  cpKnobClass,
  cpLevelHeadClass,
  cpLevelSectionClass,
  cpOptionNoteClass,
  cpPointClass,
  cpPointFilledClass,
  cpPointsClass,
  cpResetEffortBtnClass,
  cpScaleClass,
  cpSegmentBtnClass,
  cpSegmentsClass,
  cpStopBtnClass,
  cpStopsClass,
  cpTrackClass,
} from './models.styles';

const levels = {
  off: '关闭', auto: '自动', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最大', persistent: '持续',
};
const modes = { off: '关闭', auto: '自动', manual: '手动' };
const speeds = { std: '标准', slow: '慢速', fast: '快速', ultrafast: '极速' };
const speedOrder: ModelSpeed[] = ['std', 'slow', 'fast', 'ultrafast'];

/** 工具栏只回显当前模型允许的选择，标准速度不加后缀。 */
export function modelDetail(model: ModelSummary, options: ModelOptions) {
  const speed = options.modelSpeed ?? model.defaultSpeed;
  const effort = options.thinkingLevel;
  return [effort && levels[effort], speed && speed !== 'std' && speeds[speed]]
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
    {efforts.length > 0 && <div className={cpLevelSectionClass}>
      <div className={cpLevelHeadClass}>
        <span id="effortTitle">思考模式</span>
        <div className={cpSegmentsClass} role="group" aria-labelledby="effortTitle">
          {(['off', 'auto', 'manual'] as const).map(value => {
            if (value === 'off' && !model.supportsOff) return null;
            const active = value === 'manual' ? !!fixed : level === value;
            return <button key={value} type="button" className={cpSegmentBtnClass} aria-pressed={active} data-mode={value}
              data-cp-autofocus={active && (!fixed || efforts.length < 2) ? '' : undefined}
              onClick={() => change(value === 'manual' ? manual : value)}>{modes[value]}</button>;
          })}
        </div>
        <button type="button" id="resetEffort" className={cpResetEffortBtnClass} aria-label="恢复默认等级" title="恢复默认等级"
          disabled={level === defaultLevel} onClick={() => update({ modelSpeed: options.modelSpeed })}>
          <RotateCcw className={cpIconClass} aria-hidden="true" />
        </button>
      </div>
      {fixed && (efforts.length > 1 ? <Rail efforts={efforts} level={fixed} change={change} />
        : <p className={cpOptionNoteClass}>固定等级：{levels[fixed]}</p>)}
    </div>}
    {model.speeds.length > 1 && <div className={cpLevelSectionClass}>
      <div className={cpLevelHeadClass}>
        <span id="speedTitle">响应速度</span>
        <div className={cpSegmentsClass} role="group" aria-labelledby="speedTitle">
          {speedOrder.filter(value => model.speeds.includes(value)).map(value =>
            <button type="button" key={value} className={cpSegmentBtnClass} data-speed={value} aria-pressed={value === speed}
              onClick={() => update({ ...choices[key], modelSpeed: value })}>{speeds[value]}</button>)}
        </div>
      </div>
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
  return <div className={cpScaleClass}>
    <div ref={track} className={cn(cpTrackClass, flow > 0 && 'has-flow')} aria-hidden="true"
      style={{ '--ratio': index / (efforts.length - 1) } as CSSProperties}>
      <div className={cn(cpFillClass, flow > 0 && cpFillFlowClass)} /><div className={cpPointsClass}>{efforts.map((key, i) =>
        <i key={key} className={i < index ? cpPointFilledClass : cpPointClass} />)}</div>
      <div className={cpKnobClass} />
    </div>
    <input id="effortSlider" className={cpEffortSliderClass} ref={slider} type="range" min={0} max={efforts.length - 1} step={1}
      aria-label="思考等级" aria-valuetext={levels[level]} value={index} data-cp-autofocus
      onChange={event => change(efforts[event.currentTarget.valueAsNumber]!)} />
    <div className={cpStopsClass}>{efforts.map(key => <button type="button" key={key} className={cpStopBtnClass} tabIndex={-1}
      data-level={key} aria-pressed={key === level} onClick={() => {
        change(key);
        slider.current?.focus({ preventScroll: true });
      }}>{levels[key]}</button>)}</div>
  </div>;
}
