/** 设置页与两处检索共用的电脑操作术语。 */
import type { ComputerPreferences } from '@omp-bot/protocol';
import { AppWindow, Layers, LockKeyhole, Monitor, MousePointer2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export const computerSetting = {
  title: '电脑操作', summary: '管理助手能否操作电脑，以及何时接管键盘和鼠标。', icon: Monitor,
  keywords: ['桌面操作', '键鼠', '键盘', '鼠标', '屏幕', '截图', 'computer'],
};

export const computerAccess = {
  label: '启用电脑操作',
  hint: '允许助手读取屏幕和操作应用。需要系统权限或操作确认时，仍由你决定；关闭会释放当前的电脑控制。',
};

export const computerTakeover = {
  label: '前台接管策略',
  hint: '接管会使用你的键盘和鼠标，并可能切换前台窗口。可在支持的平台按 Esc 停止，也可停止当前回复。',
  keywords: ['接管', '窗口', 'takeover'],
};

type TakeoverOption = {
  /** 原生策略标识。 */ value: ComputerPreferences['takeover'];
  /** 策略的用户可见名称。 */ label: string;
  /** 该策略如何使用前台键鼠。 */ detail: string;
  /** 策略的示意图标。 */ icon: LucideIcon;
};

export const takeoverOptions: readonly TakeoverOption[] = [
  { value: 'fallback', label: '后台优先', icon: Layers,
    detail: '先尝试后台操作。没有可用的后台方式时，短暂切到目标窗口，操作后交还焦点；助手也可请求接管。' },
  { value: 'foreground', label: '前台窗口', icon: AppWindow,
    detail: '由工作台决定：目标窗口已有焦点，或没有可用的后台方式时，才接管键鼠。' },
  { value: 'always', label: '始终前台', icon: MousePointer2,
    detail: '由工作台为每次窗口或控件输入接管键鼠，必要时切到目标窗口，操作后交还焦点。' },
  { value: 'refuse', label: '仅后台', icon: LockKeyhole,
    detail: '不接管键鼠。没有可用的后台方式就拒绝操作，也会拒绝置前、桌面输入和会占用键盘的系统菜单。' },
];