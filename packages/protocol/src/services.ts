/** 项目守护进程的只读投影。所有标识都不是直接进程控制权。 */
export interface ServiceItem {
  /** 原生单元标识。 */ id: string;
  /** 当前实例代次，重启同名服务后不可复用。 */ generation: string;
  /** 显示名称，不能作为控制目标。 */ name: string;
  /** 规范化项目位置。 */ project: string;
  /** 提交前向用户展示的影响范围。 */ leases: number;
  /** 最近一次真实快照。 */ status: 'starting' | 'running' | 'stopped' | 'failed' | 'unknown';
  /** 具备本实例租约且可按代次停止，服务端仍须重查。 */ canStop?: true;
  /** 实际启动时间，毫秒。 */ startedAt?: number;
  /** 已退出且确有记录时提供。 */ exitCode?: number;
  /** 脱敏后的启动命令摘要（供只读输出页展示与复制）。 */ command?: string;
  /** 启动目录（只读展示）。 */ cwd?: string;
}

/** 会话对应项目的可见服务。无连接与空清单不同。 */
export interface ServiceDirectory {
  /** 可用、会话不活跃、无法确认或未启用。 */ status: 'ready' | 'inactive' | 'unknown' | 'disabled';
  /** 独立于普通后台作业。 */ items: ServiceItem[];
}

/** 原子复核实例及影响后停止；变更须重新确认。 */
export interface ServiceStopResult {
  /** 真实停止结果。 */ outcome: 'stopped' | 'changed' | 'inactive' | 'failed';
}

/** 只接受用户已确认过的具体实例和影响，不接受按名字或 PID 停止。 */
export function isServiceTarget(input: unknown): input is ServiceItem {
  const target = input as Partial<ServiceItem> | undefined;
  return target?.canStop === true && (target.status === 'starting' || target.status === 'running') &&
    typeof target.id === 'string' && !!target.id && typeof target.name === 'string' && !!target.name &&
    typeof target.project === 'string' && !!target.project && typeof target.generation === 'string' && !!target.generation &&
    typeof target.leases === 'number' && Number.isSafeInteger(target.leases) && target.leases > 0;
}
