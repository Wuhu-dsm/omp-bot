/** 与工作台保存路径解耦的电脑操作权限开关和原生策略单选组。 */
import type { ComputerPreferences } from '@omp-bot/protocol';
import { Check } from 'lucide-react';
import { computerAccess, computerSetting, computerTakeover, takeoverOptions } from './options';
import {
  COMPUTER_ACCESS_CLASS,
  COMPUTER_ACCESS_DESC_CLASS,
  COMPUTER_ACCESS_ICON_CLASS,
  COMPUTER_COPY_TITLE_CLASS,
  COMPUTER_HIDDEN_INPUT_CLASS,
  COMPUTER_OPTIONS_CLASS,
  COMPUTER_OPTION_CARD_CLASS,
  COMPUTER_OPTION_CLASS,
  COMPUTER_OPTION_DESC_CLASS,
  COMPUTER_OPTION_ICON_CLASS,
  COMPUTER_RADIO_CLASS,
  COMPUTER_SWITCH_CLASS,
  COMPUTER_TAKEOVER_DESC_CLASS,
  COMPUTER_TRACK_CLASS,
} from './styles';

type Props = {
  /** 当前要展示的控件，可由设置搜索单独打开。 */ item: 'computerAccess' | 'computerTakeover';
  /** 已保存的电脑操作偏好，旧配置未记录时不启用。 */ computer?: ComputerPreferences;
  /** 通过工作台提交完整偏好，保留未改动的另一项设置。 */ change(computer: ComputerPreferences): void;
};

const defaults: ComputerPreferences = { enabled: false, takeover: 'fallback' };

/** 仅在用户明确更改控件时提交设置；关闭时仍可查看和配置接管策略。 */
export function ComputerControl({ item, computer = defaults, change }: Props) {
  const { enabled, takeover } = computer;
  if (item === 'computerAccess') {
    const Icon = computerSetting.icon;
    return <div className={COMPUTER_ACCESS_CLASS} data-enabled={enabled}>
      <span className={COMPUTER_ACCESS_ICON_CLASS} aria-hidden="true"><Icon size={21} /></span>
      <div className="computer-access-copy">
        <strong className={COMPUTER_COPY_TITLE_CLASS}>{computerAccess.label}</strong>
        <p className={COMPUTER_ACCESS_DESC_CLASS} id="computer-access-help">{computerAccess.hint}</p>
      </div>
      <label className={COMPUTER_SWITCH_CLASS}>
        <input type="checkbox" className={COMPUTER_HIDDEN_INPUT_CLASS} role="switch" aria-label={computerAccess.label}
          aria-describedby="computer-access-help" checked={enabled}
          onChange={event => change({ enabled: event.currentTarget.checked, takeover })} />
        <span className={COMPUTER_TRACK_CLASS} aria-hidden="true" />
        <span aria-hidden="true">{enabled ? '已开启' : '已关闭'}</span>
      </label>
    </div>;
  }

  return <div className="computer-takeover">
    <p className={COMPUTER_TAKEOVER_DESC_CLASS} id="computer-takeover-help">{computerTakeover.hint}</p>
    <div className={COMPUTER_OPTIONS_CLASS} role="radiogroup" aria-label={computerTakeover.label} aria-describedby="computer-takeover-help">
      {takeoverOptions.map(({ value, label, detail, icon: Icon }) => <label className={COMPUTER_OPTION_CLASS} key={value}>
        <input type="radio" className={COMPUTER_HIDDEN_INPUT_CLASS} name="computer-takeover" value={value} aria-label={label}
          aria-describedby={`computer-takeover-${value}`} checked={takeover === value}
          onChange={() => change({ enabled, takeover: value })} />
        <span className={COMPUTER_OPTION_CARD_CLASS}>
          <span className={COMPUTER_OPTION_ICON_CLASS} aria-hidden="true"><Icon size={17} /></span>
          <span className="computer-option-copy">
            <strong className={COMPUTER_COPY_TITLE_CLASS}>{label}</strong>
            <span className={COMPUTER_OPTION_DESC_CLASS} id={`computer-takeover-${value}`}>{detail}</span>
          </span>
          <span className={COMPUTER_RADIO_CLASS} aria-hidden="true"><Check size={12} strokeWidth={2.5} /></span>
        </span>
      </label>)}
    </div>
  </div>;
}
