/** 资源评审的本地快照。仅复用会话的进程标识，不查询操作系统，不修改会话。 */
window.resourceSample = (() => {
  const MB = 1024 * 1024;
  const sizes = new Map([[13208, 268], [8640, 184], [16012, 396], [9584, 224], [29412, 392], [45832, 236]]);
  const desktop = [
    { kind: "desktop", name: "主进程", pid: 11264, bytes: 188 * MB },
    { kind: "desktop", name: "工作台渲染进程", pid: 14596, bytes: 424 * MB },
    { kind: "helper", name: "图形进程", pid: 11872, bytes: 136 * MB },
    { kind: "helper", name: "网络服务", pid: 12648, bytes: 48 * MB },
  ];

  /** 样例大小与进程号绑定，切换会话或重排列表不会改变同一进程的用量。 */
  return sessions => {
    const processes = sessions
      .filter(item => item.pid && item.status !== "asleep")
      .map(({ title, project, status, pid }) => ({
        kind: "worker", name: title, project, status, pid, bytes: (sizes.get(pid) ?? 192) * MB,
      }));
    return { sample: true, physicalBytes: 32 * 1024 * MB, processes: [...processes, ...desktop] };
  };
})();

/** 按进程号去重。先按字节汇总，再计算应用占整机的比例，展示层独立处理单位。 */
window.resourceTotals = snapshot => {
  const seen = new Set();
  const groups = [
    { key: "worker", name: "会话内核", rows: [], bytes: 0 },
    { key: "desktop", name: "工作台", rows: [], bytes: 0 },
    { key: "helper", name: "辅助进程", rows: [], bytes: 0 },
  ];
  let total = 0;
  for (const item of snapshot.processes) {
    if (seen.has(item.pid)) continue;
    seen.add(item.pid);
    const group = groups.find(g => g.key === item.kind);
    group.rows.push(item);
    // 部分进程缺值时不把已知小计冒充完整用量。
    const bytes = Number.isFinite(item.bytes) ? item.bytes : NaN;
    group.bytes += bytes;
    total += bytes;
  }
  return {
    groups: groups.filter(g => g.rows.length), total, count: seen.size,
    physical: snapshot.physicalBytes, sample: snapshot.sample,
    percent: snapshot.physicalBytes && Number.isFinite(total) ? (100 * total / snapshot.physicalBytes).toFixed(1) + "%" : "—",
  };
};
