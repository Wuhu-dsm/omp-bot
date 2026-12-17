import type { ToolImageRef } from './types.ts';

/** 桌面用户显式选取的原生电脑操作策略。项目设置不能扩大授权。 */
export interface ComputerPreferences {
  /** 是否允许向主会话公开原生 Eval 电脑操作。 */ enabled: boolean;
  /** 后台优先、仅当前台目标、总是前台或拒绝接管。 */ takeover: 'fallback' | 'foreground' | 'always' | 'refuse';
}

/** 冷启动与进程间都不得以不认识的前台策略启用控制。 */
export function isComputerPreferences(input: unknown): input is ComputerPreferences {
  const value = input as Partial<ComputerPreferences> | undefined;
  return typeof value?.enabled === 'boolean' && (value.takeover === 'fallback' || value.takeover === 'foreground' ||
    value.takeover === 'always' || value.takeover === 'refuse');
}

/** 只记录原生调用与真实审批的事实，不带代码、目标、键入值或截图路径。 */
export interface ComputerActivity {
  /** 宿主给此条活动分配的同次调用内序号。 */ id: number;
  /** 原生操作类别；审批开始时可能还未进入实际调用。 */
  action: 'request' | 'capabilities' | 'inspect' | 'screenshot' | 'input' | 'run' | 'act' | 'dry-run' | 'expect' | 'close' | 'control' | 'canvas' | 'audio';
  /** 已观察到的调用或审批状态；未回报终态不视为完成。 */
  status: 'running' | 'awaiting' | 'approved' | 'complete' | 'denied' | 'stopped' | 'failed' | 'unavailable' | 'incomplete';
  /** 此活动首次出现的真实时间戳。 */ started: number;
  /** 实际终态时间戳。 */ ended?: number;
  /** 桌面操作审批或原生敏感确认类别（前台接管、精确/连续截屏、手势、粘贴、远端视图、系统音频或兜底确认）。 */
  confirmation?: 'approval' | 'takeover' | 'capture' | 'frames' | 'gesture' | 'paste' | 'viewer' | 'audio' | 'consent';
  /** 平台原生能力给出的三个支持位，不是桌面应用的授权判断。 */
  capabilities?: {
    /** 能否捕获画面。 */ capture: boolean;
    /** 能否执行输入。 */ input: boolean;
    /** 能否读取辅助功能树。 */ accessibility: boolean;
  };
  /** 原生直接查询或申请明确返回的前台控制状态；只描述当时。 */
  control?: 'active' | 'inactive';
  /** 原生条件检查的判断，只保留布尔结论。 */
  conditionMet?: boolean;
  /** 截图受保护、未返回像素，或混合输出无法核对截图身份。 */
  capture?: 'protected' | 'not-returned' | 'unattributed';
  /** 已与同次 Eval 终态图片核对的可见截图。 */
  images?: ToolImageRef[];
}
