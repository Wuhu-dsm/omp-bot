/** 设置面板「动态背景」2×2 实时预览单选卡选择器（深浅双主题联动重绘）。 */
import { Check } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { BackgroundTheme } from '../../shared/desktop';
import { BACKGROUND_THEMES, renderBackgroundPreview } from '../effects/pixel-bg';
import type { Preferences } from '../model';
import {
  BG_PICKER_BADGE_CLASS,
  BG_PICKER_CANVAS_CLASS,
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

interface PreviewCanvasProps {
  /** 预览的动态背景主题标识。 */
  background: BackgroundTheme;
  /** 当前工作台深浅配色，用于实时重绘对应的白昼或暗夜画面。 */
  theme: Preferences['theme'];
}

function BackgroundThumbnail({ background, theme }: PreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderBackgroundPreview(canvas, background, theme);
  }, [background, theme]);

  return <canvas ref={canvasRef} className={BG_PICKER_CANVAS_CLASS} aria-hidden="true" />;
}

interface BackgroundPickerProps {
  /** 当前选中的背景主题。 */
  value: BackgroundTheme;
  /** 当前工作台深浅配色。 */
  theme: Preferences['theme'];
  /** 选中新背景主题时的回调。 */
  pick(value: BackgroundTheme): void;
}

/** 展示 GTA 6 与任天堂四套低开销像素背景的实时缩略图与简介，点击即时切换。 */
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
            <BackgroundThumbnail background={item.id} theme={theme} />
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
