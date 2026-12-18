/** 探索的按钮与画面中的可命中物件共用同一条动作入口。 */
import { ChevronLeft } from 'lucide-react';
import { DEFAULT_BACKGROUND_THEME, type BackgroundTheme } from '../../shared/desktop';
import { activateLandscape } from '../effects/pixel-bg';
import { cn } from '../lib/cn';
import { WindowControls } from '../shell/titlebar';
import { useWorkbench } from '../store';
import { EXPLORE_ACTIONS_CLASS, EXPLORE_BUTTON_CLASS, EXPLORE_RETURN_CLASS, EXPLORE_WINDOWS_CLASS } from './explore.styles';

const actions = {
  vice: [['car', '跟拍街角的车'], ['bridge', '请求通船'], ['coast', '选沿岸'], ['canal', '选过桥'], ['rain', '切换雨势']],
  kingdom: [['gear', '启动齿轮'], ['mail', '打开邮筒']],
  hyrule: [['wind', '吹过草坡'], ['fire', '点燃营火']],
  gameboy: [['scan', '扫描矿带'], ['mine', '采集矿石']],
} as const satisfies Record<BackgroundTheme, readonly (readonly [string, string])[]>;

/** 全景仅覆盖工作台，不覆盖画布；除按钮外的区域由场景处理指针。 */
export function ExplorePanel({ close }: { /** 返回原来的工作台。 */ close(): void }) {
  const background = useWorkbench(state => state.prefs.background ?? DEFAULT_BACKGROUND_THEME);
  return <>
    <button type="button" className={cn(EXPLORE_BUTTON_CLASS, EXPLORE_RETURN_CLASS)} aria-label="返回工作台" onClick={close}>
      <ChevronLeft size={16} aria-hidden="true" />返回工作台
    </button>
    <WindowControls className={EXPLORE_WINDOWS_CLASS} />
    <div className={EXPLORE_ACTIONS_CLASS} role="group" aria-label="场景动作">
      {actions[background].map(([target, label]) => <button key={target} type="button" className={EXPLORE_BUTTON_CLASS}
        data-land-action={target} onClick={() => activateLandscape(target)}>{label}</button>)}
    </div>
  </>;
}
