/** 锁定 OMP 19.7.1 的内置目录；别名和原生仅终端标记由 Worker 适配层的真实注册表测试校验。 */
const entries = [
  ['security', '查看安全审查'],
  ['settings', '打开设置', 1],
  ['setup', '配置供应商', 1, 'providers'],
  ['plan', '进入计划模式', 1],
  ['plan-review', '切换计划审查', 1],
  ['vibe', '启用宽松编辑模式', 1],
  ['precise', '启用精确编辑模式', 1],
  ['goal', '设置持续目标', 1],
  ['guided-goal', '引导目标模式', 1],
  ['loop', '设置循环任务', 1],
  ['queue', '排队等待执行的消息', 1],
  ['model', '选择当前模型', 0, 'models'],
  ['switch', '临时切换模型'],
  ['fast', '快速响应模式'],
  ['ultrafast', '极速响应模式'],
  ['slow', '慢速响应模式'],
  ['skillful', '切换技能列表提示'],
  ['extended-context', '切换扩展上下文'],
  ['computer', '管理电脑操作'],
  ['ratchet', '启动渐进式工作循环'],
  ['prewalk', '配置模型交接'],
  ['modelpreset', '管理模型预设'],
  ['sampling', '调整模型采样参数'],
  ['effort', '选择思考等级'],
  ['advisor', '使用顾问'],
  ['export', '导出会话'],
  ['trace', '检查会话追踪'],
  ['dump', '导出诊断信息'],
  ['share', '分享会话'],
  ['collab', '管理协作', 1],
  ['join', '加入协作会话', 1],
  ['leave', '离开协作会话', 1],
  ['browser', '管理浏览器连接'],
  ['copy', '复制最后一条回答', 1],
  ['open', '打开当前会话文件', 1],
  ['secrets', '管理机密值', 1],
  ['schedule', '管理定时任务', 1],
  ['todo', '管理待办任务'],
  ['session', '查看会话概览'],
  ['jobs', '查看后台活动'],
  ['usage', '查看供应商使用量'],
  ['wrapped', '查看年度使用回顾', 1],
  ['stats', '打开本地统计面板'],
  ['perf', '查看性能统计'],
  ['changelog', '查看更新记录'],
  ['hotkeys', '查看快捷键', 1],
  ['tools', '查看可用工具'],
  ['context', '查看上下文用量'],
  ['extensions', '查看扩展控制台', 1, 'status'],
  ['agents', '打开子代理设置', 1],
  ['git', '打开 Git 编辑界面', 1],
  ['local', '打开会话文件', 1],
  ['hub', '查看子代理动态', 1, 'subagents'],
  ['branch', '从旧消息创建分支', 1, 'rewind'],
  ['fork', '分出当前会话', 1],
  ['tree', '浏览会话树', 1],
  ['login', '打开供应商登录', 1],
  ['logout', '管理已登录的供应商账号', 1],
  ['mcp', '管理 MCP 服务'],
  ['commit', '生成 Git 提交'],
  ['ssh', '通过 SSH 工作'],
  ['new', '打开新会话', 1],
  ['fresh', '重置供应商会话状态'],
  ['clear', '清空当前上下文', 1],
  ['delete', '删除当前会话', 1],
  ['compact', '压缩当前上下文'],
  ['reload', '重新加载配置与扩展', 0, 'refresh'],
  ['shake', '移除上下文中的大块内容'],
  ['handoff', '创建继续工作的交接摘要'],
  ['resume', '查找并打开历史会话', 1],
  ['pin', '切换当前会话的置顶状态'],
  ['unpin', '取消会话置顶'],
  ['btw', '发起旁支提问', 1],
  ['tan', '启动旁支任务', 1],
  ['omfg', '根据反馈制定行为规则', 1],
  ['cleanse', '并行修复项目诊断问题', 1],
  ['retry', '重试上一条消息'],
  ['debug', '查看调试记录', 1],
  ['memory', '管理记忆'],
  ['rename', '更改会话名称'],
  ['move', '更改工作目录', 0, 'cd'],
  ['wt', '管理工作树', 0, 'worktree'],
  ['add-dir', '添加附加工作目录'],
  ['remove-dir', '移除附加工作目录'],
  ['dirs', '列出工作目录'],
  ['exit', '退出应用', 1],
  ['restart', '重启应用', 1],
  ['marketplace', '管理扩展市场'],
  ['plugins', '管理插件', 0, 'plugin'],
  ['skills', '管理技能', 1],
  ['force', '强制修改本轮的发送方式', 0, 'force:'],
  ['live', '切换实时视图', 1],
  ['record', '记录终端交互', 1],
  ['pause', '暂停或恢复代理', 1],
  ['forget-approvals', '清除已经记住的审批'],
  ['quit', '退出应用', 1, 'q'],
] as const satisfies readonly (readonly [string, string, (0 | 1)?, ...string[]])[];

export type SlashName = typeof entries[number][0];

const destinations = {
  settings: 'general', setup: 'providers', login: 'providers', logout: 'providers', computer: 'computer',
  plan: 'plan', 'plan-review': 'planReview',
  precise: 'precise', goal: 'goal', 'guided-goal': 'guidedGoal', pause: 'pause', schedule: 'schedule',
  model: 'model', effort: 'effort', agents: 'agents', hotkeys: 'shortcuts', new: 'new', resume: 'search',
  session: 'overview', jobs: 'jobs', hub: 'hub', context: 'context', usage: 'usage',
  rename: 'rename', pin: 'pin', unpin: 'unpin', move: 'project', wt: 'worktrees', dirs: 'project', fork: 'fork', copy: 'copy',
} as const satisfies Partial<Record<SlashName, string>>;

/** 面向中文检索的命令关键词映射（支持输入 /计划 等中文匹配，界面展示使用无前导斜杠的指令名称）。 */
const searchHints: Partial<Record<SlashName, string>> = {
  plan: '计划模式', 'plan-review': '计划审阅',
  precise: '精准模式 裁判复核', goal: '目标模式 自主运行', 'guided-goal': '引导目标 访谈',
  pause: '全局暂停 冻结 恢复', schedule: '定时任务 跨休眠 闹钟',
  pin: '置顶会话', unpin: '取消置顶',
  fork: '创建分支', compact: '压缩上下文', settings: '设置', setup: '配置供应商',
  model: '切换模型', effort: '思考等级', new: '新建会话', resume: '搜索历史',
  jobs: '后台作业', hub: '子代理动态', context: '上下文用量', usage: '额度用量',
  rename: '重命名会话', move: '切换目录', wt: '工作树', copy: '复制回复',
};

export type SlashDestination = typeof destinations[keyof typeof destinations];

export interface SlashEntry {
  /** 原生命令名称，不含前导斜杠。 */ name: SlashName;
  /** 原生注册表中的其他精确拼写。 */ aliases: readonly string[];
  /** 用户可辨识的中文用途。 */ label: string;
  /** OMP 原生没有非终端处理器；与桌面是否有对应功能无关。 */ tuiOnly: boolean;
  /** 已存在的桌面目标；缺省表示未启用。 */ destination?: SlashDestination;
}

/** 展示和路由使用同一份目录；不接受动态扩展提供的命令。 */
export const slashCatalog: readonly SlashEntry[] = entries.map(([name, label, tui, ...aliases]) => ({
  name, label, aliases, tuiOnly: tui === 1, destination: (destinations as Partial<Record<SlashName, SlashDestination>>)[name],
}));
const byName = new Map<string, SlashEntry>();
for (const entry of slashCatalog) {
  byName.set(entry.name, entry);
  for (const alias of entry.aliases) byName.set(alias, entry);
}

/** 查询原生命令或完整别名，不把其他冒号后内容视为扩展命令。 */
export function lookupSlash(name: string): SlashEntry | undefined {
  return byName.get(name);
}

/** 保持原生目录顺序；别名可检索但不重复占一行。 */
export function slashCompletions(query: string): readonly SlashEntry[] {
  if (!query) return slashCatalog;
  const term = query.toLowerCase();
  const hits = slashCatalog.filter(entry => entry.name.startsWith(term) || entry.aliases.some(alias => alias.startsWith(term)) ||
    entry.label.includes(term) || (searchHints[entry.name]?.includes(term) ?? false));
  // 优先展示桌面已启用且前缀精确命中的常用命令（如输入 /p 时置顶 /plan）。
  return hits.slice().sort((a, b) => Number(Boolean(b.destination)) - Number(Boolean(a.destination)) ||
    Number(b.name.startsWith(term)) - Number(a.name.startsWith(term)));
}
