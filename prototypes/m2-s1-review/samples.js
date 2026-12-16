/** 工作台演示数据。按最近更新时间排列，所有进程编号仅用于示意。 */
window.reviewSessions = [
  {
    id: "stream", title: "优化会话搜索性能", project: "omp-bot", updated: "刚刚", status: "ready", pid: 13208,
    body: "先查会话标题和项目路径，再查正文。文件未变时复用缓存，搜索不会启动内核。",
  },
  {
    id: "tools", title: "修复工作区路径校验", project: "omp-bot", updated: "3 分钟", status: "ready", pid: 8640,
    body: "已修复根目录无法打开的问题。4 项工作区路径回归测试全部通过。",
  },
  {
    id: "mixed", title: "检查盘符根目录识别", project: "omp-bot", updated: "5 分钟", status: "asleep",
    body: "检查工作区路径处理，修复盘符根目录打不开的问题，再跑一下回归测试。",
  },
  {
    id: "sync", title: "核对跨端同步进度", project: "notes-desktop", updated: "6 分钟", status: "running", pid: 16012,
    body: "正在逐项核对本地记录和云端版本，已确认首批笔记的更新时间一致。",
  },
  {
    id: "access", title: "整理图标资源", project: "design-kit", updated: "8 分钟", status: "pending", pid: 9584,
    body: "图标已经按用途分组。还有两份同名文件，需要确认要保留哪个版本。",
  },
  {
    id: "index", title: "排查历史记录重复问题", project: "omp-bot", updated: "23 分钟", status: "asleep",
    body: "搜索结果包含了子目录中的临时会话。只读取主会话目录后，重复记录消失了。",
  },
  {
    id: "cache", title: "缩小离线缓存体积", project: "notes-desktop", updated: "1 小时", status: "asleep",
    body: "缓存正文和缩略图即可。原图在首次打开笔记时加载，最近使用的笔记优先保留。",
  },
  {
    id: "keys", title: "检查快捷键冲突", project: "omp-bot", updated: "2 小时", status: "asleep",
    body: "全局搜索使用 Ctrl+K。中文输入法选词时，回车只提交候选词。",
  },
  {
    id: "theme", title: "调整浅色主题对比度", project: "design-kit", updated: "昨天", status: "asleep",
    body: "浅色主题的分隔线已调淡，按钮文字和搜索结果摘要保留足够的对比度。",
  },
];
