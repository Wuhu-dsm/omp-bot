/** 设置只加载四张当前配色的定帧，不创建预览舞台。 */
import { Check } from 'lucide-react';
import type { BackgroundTheme } from '../../shared/desktop';
import { BACKGROUND_THEMES } from '../effects/pixel-bg/types';
import type { Preferences } from '../model';
import {
  BG_PICKER_BADGE_CLASS,
  BG_PICKER_IMAGE_CLASS,
  BG_PICKER_CARD_CLASS,
  BG_PICKER_DESC_CLASS,
  BG_PICKER_GRID_CLASS,
  BG_PICKER_HEAD_CLASS,
  BG_PICKER_INPUT_CLASS,
  BG_PICKER_LABEL_CLASS,
  BG_PICKER_META_CLASS,
  BG_PICKER_THUMB_CLASS,
  BG_PICKER_TITLE_CLASS,
} from './background-picker.styles';
import { SETTINGS_TICK_CLASS } from './settings.styles';

interface BackgroundPickerProps {
  /** 当前选中的背景主题。 */
  value: BackgroundTheme;
  /** 当前工作台深浅配色。 */
  theme: Preferences['theme'];
  /** 选中新背景主题时的回调。 */
  pick(value: BackgroundTheme): void;
}

/** 保留原生单选组的方向键操作与即时保存。 */
export function BackgroundPicker({ value, theme, pick }: BackgroundPickerProps) {
  return <div className={BG_PICKER_GRID_CLASS} role="radiogroup" aria-label="动态背景主题">
    {BACKGROUND_THEMES.map(item => (
      <label key={item.id} className={BG_PICKER_LABEL_CLASS} data-bg-option={item.id}>
        <input
          type="radio"
          className={BG_PICKER_INPUT_CLASS}
          name="background"
          value={item.id}
          checked={value === item.id}
          onChange={() => pick(item.id)}
        />
        <span className={BG_PICKER_CARD_CLASS}>
          <span className={BG_PICKER_THUMB_CLASS}>
            <img className={BG_PICKER_IMAGE_CLASS} alt="" draggable={false}
              src={new URL(`../effects/pixel-bg/previews/${item.id}-${theme}.webp`, import.meta.url).href} />
            <span className={BG_PICKER_BADGE_CLASS}>{item.badge}</span>
          </span>
          <span className={BG_PICKER_META_CLASS}>
            <span className={BG_PICKER_HEAD_CLASS}>
              <strong className={BG_PICKER_TITLE_CLASS}>{item.label}</strong>
              <span className={SETTINGS_TICK_CLASS}><Check size={13} /></span>
            </span>
            <span className={BG_PICKER_DESC_CLASS}>{item.description}</span>
          </span>
        </span>
      </label>
    ))}
  </div>;
}
