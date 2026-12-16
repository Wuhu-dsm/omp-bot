/* 桌面研发评审用的本地事件样例。路径用于解释任务，不读取仓库、不执行命令。 */

export const sceneNames = ['live', 'approval', 'done', 'failed', 'tree'];
export const demoQuestion = '梳理桌面工作台从启动到首屏可输入的链路，找出值得优先验证的环节。先给证据和验证方案，不改代码。';
export const demoOpening = '样例中，三位子代理并行核对窗口启动、首屏渲染和回归覆盖，再把证据汇成一条可验证的时间线。';

/** 每个角色的样例任务、探索记录、阶段性汇报和结果。 */
export const cast = {
  research: {
    name: '启动链路研究员', short: '启动链路', seed: 0, model: 'deepseek-v4-pro', effort: '高',
    task: '追踪窗口创建、恢复和首屏可交互之间的边界。',
    assignment: '请从 `apps/desktop/src/main` 核对窗口创建与首次展示的路径。**只梳理启动边界**，区分窗口已显示和输入器可用，不改代码。',
    action: '核对窗口生命周期',
    actionBody: '沿 `apps/desktop/src/main/index.ts` 找到 `window-lifecycle.ts`，记录 Electron 就绪到窗口生命周期分支的交接点。保留窗口恢复与冷启动的区别。',
    report: `初步结论：**窗口已显示，不等于工作台可交互。** 以 \`apps/desktop/src/main/window-lifecycle.ts\` 为窗口侧的定位点，输入器就绪应由渲染端单独记一笔。

**窗口启动。** 从 \`apps/desktop/src/main/index.ts\` 沿 Electron 就绪回调追到窗口创建，记录创建与展示两个节点。已有窗口重新出现，应算作恢复而不是冷启动。

**桥接交接。** 查看 \`apps/desktop/src/preload/index.ts\` 暴露的桌面桥接，再到渲染端入口。不把某个窗口事件当成桥接已经响应的凭据。

**首条可用输入。** 记录输入器首次可编辑；用隔离的样例环境验证一次键盘提交。首屏有内容但输入器未就绪，是两个不同的检查结果。

**测量建议。** 分开记窗口展示、渲染端挂载、输入器可用三段，不在不同进程之间直接相减时间戳。这个回报只给测点，还没有执行耗时采集。`,
    result: '启动边界已梳理。保留 **窗口创建、首次展示、输入器可用** 三个测点；把窗口恢复排除在冷启动样本外。',
  },
  render: {
    name: '首屏渲染分析员', short: '首屏渲染', seed: 3, model: 'gpt-oss-120b', effort: '中',
    task: '区分渲染挂载、会话恢复与输入器变为可编辑。',
    assignment: '请从 `apps/desktop/src/renderer/index.tsx` 往下追。标记页面挂载和输入就绪可能分开的环节，不做构建。',
    action: '定位渲染入口与输入器',
    actionBody: '核对 `renderer/index.tsx` 与 `renderer/composer` 的职责，准备分别记录首次挂载和输入状态。',
    report: '已定位 `renderer/index.tsx`。建议**同时保留挂载与可编辑信号**：恢复会话时，即使先有正文，也要等输入器解除保护后再记可用。',
    result: '渲染侧采用 **首次挂载、输入器可编辑** 两个独立标记，并对空白工作台和恢复会话分别采样。',
  },
  verify: {
    name: '回归覆盖分析员', short: '回归覆盖', seed: 1, model: 'deepseek-v4-flash', effort: '中',
    task: '挑出可复用的离屏验收路径，并给出最小验证矩阵。',
    assignment: '请查看 `apps/desktop/e2e` 的现有离屏入口。只列窄验证范围，**不启动桌面、不跑全套**。',
    action: '盘点离屏入口',
    actionBody: '参考 `apps/desktop/e2e/desktop.mjs` 的现有启动时间观测；新测点应同 Worker 握手耗时分开。',
    report: '最小矩阵是**冷启动、恢复会话**两条路径，每条只测窗口展示和输入可用。现有 Worker 握手用时保留，不代替首屏指标。',
    result: '验收范围限定在 **隔离目录、离屏窗口、一次输入**，不运行整套、不接真实模型。',
  },
  timing: {
    name: '测点校对员', short: '测点校对', seed: 4, model: 'deepseek-v4-flash', effort: '中',
    task: '校对窗口展示与首条可用输入的样例测点。',
    assignment: '请从窗口侧向渲染侧校对测点，保留待确认的差异。',
    result: '校对完成。窗口展示和输入可用必须分别记录。',
  },
  bridge: {
    name: '桥接复核员', short: '桥接复核', seed: 5, model: 'gpt-oss-120b', effort: '中',
    task: '复核样例中的桥接状态；本项的作业随后移交主会话。',
    assignment: '请单独复核桥接响应，不从窗口显示推算响应时间。',
    result: '桥接作业已在移交后独立完成。',
  },
  preflight: {
    name: '采样预检员', short: '采样预检', seed: 2, model: 'deepseek-v4-flash', effort: '中',
    task: '准备第三层采样的评审分支。',
  },
};

const launch = key => [{ kind: 'start', key, batch: 'parallel' }, { kind: 'message', key, from: 'parent', text: cast[key].assignment }];
const explore = key => ({ kind: 'action', key, title: cast[key].action, text: cast[key].actionBody });
const report = key => ({ kind: 'message', key, from: 'child', text: cast[key].report, open: key === 'research' });
const finish = (key, status = 'done', text = cast[key].result) => ({ kind: 'finish', key, status, text });
const request = (key, command, purpose, output) => ({ kind: 'request', key, command, purpose, output });
const merge = text => [{ kind: 'prose', text }, { kind: 'settled' }];

const retry = (key, attempt, wait, reason) => ({ kind: 'retry', key, attempt, limit: 2, wait, reason });
const exhausted = (key, reason) => ({ kind: 'retry-failed', key, attempt: 2, limit: 2, reason });
const tool = (title, text) => ({ kind: 'main-tool', title, text });
const renderedTimeout = '样例事件源连续超时，地址与凭据未记录。';

/** 树场景故意重叠两个普通工具组、多个派发和两种作业归属。 */
function treeBeats() {
  const assignment = key => ({ kind: 'message', key, from: 'parent', text: cast[key].assignment });
  const recovered = { kind: 'retry-recovered', key: 'timing', attempt: 1, limit: 2, reason: '请求恢复，继续核对样例测点。' };
  const timingDone = finish('timing');
  const progress = report('research');
  const timingRequest = request('timing', 'git diff --stat -- apps/desktop/src/main', '确认窗口测点样例所涉及的文件范围。', '样例输出：变动限制在窗口测点。');
  const otherRequest = request('render', 'git diff --stat -- apps/desktop/src/renderer', '核对首屏挂载样例的范围。', '样例输出：变动限制在渲染挂载。');
  return [
    [
      { kind: 'prose', text: '这组本地样例允许两级派发，不会更改设置。先梳理启动和首屏，再分开复核回归路径。' },
      tool('Read', '读取启动路径的样例摘要。'),
      { kind: 'group', batch: 'survey' }, { kind: 'start', key: 'research', batch: 'survey' }, { kind: 'start', key: 'render', batch: 'survey' },
      tool('Bash', '整理测点的样例输入。'), tool('Write', '记录样例结论（未写入文件）。'),
      { kind: 'group', batch: 'coverage' }, { kind: 'start', key: 'verify', batch: 'coverage' },
      { kind: 'group', batch: 'restore' }, { kind: 'start', key: 'verify-again', role: 'verify', batch: 'restore', task: '单独核对恢复会话的验收路径。' },
      assignment('research'), assignment('render'), assignment('verify'),
      { kind: 'message', key: 'verify-again', from: 'parent', text: '另开一项任务，只核对会话恢复的验收路径。' },
    ],
    [
      { kind: 'group', key: 'research', batch: 'measure' },
      { kind: 'start', key: 'timing', parent: 'research', batch: 'measure' },
      { kind: 'start', key: 'bridge', parent: 'research', batch: 'measure' },
      assignment('timing'), assignment('bridge'),
      { kind: 'tool', key: 'timing', title: 'Read · 测点样例', text: '仅核对子代理的测点样例，不计入主会话普通工具。' },
      { kind: 'handoff', key: 'bridge', text: '作业已移交主会话；派发者不变，停止派发者不会停止这个作业。' },
    ],
    [
      progress, retry('timing', 1, 6, '样例服务短暂不可用，地址已省略。'),
      retry('render', 1, 8, '等待首屏事件超时，地址已省略。'),
    ],
    [
      progress, recovered, retry('render', 2, 12, '样例事件仍未到达，地址已省略。'),
      finish('verify'), { kind: 'committed', key: 'verify-again', text: cast.verify.result },
      { kind: 'group', key: 'timing', batch: 'precheck' },
      { kind: 'finish', key: 'preflight', parent: 'timing', batch: 'precheck', beforeStart: true, status: 'failed', text: '已达到样例的两级深度上限，未启动任务。' },
    ],
    [timingRequest, otherRequest],
    [timingDone, exhausted('render', renderedTimeout), finish('render', 'failed', '重试已耗尽，首屏挂载保持未验证。'), finish('verify-again', 'done', cast.verify.result)],
    [finish('research'), finish('bridge')],
    // 迟到的审批、重试与重复完成不会复活已经结束的实例。
    [{ ...timingRequest }, { ...recovered }, { ...timingDone }, { kind: 'settled' }],
  ];
}

/** 运行、审批和终态共用同一组事件。单步只推进一个可读的节拍。 */
export function sampleBeats(scene) {
  if (scene === 'tree') return treeBeats();
  const opening = [
    [{ kind: 'prose', text: demoOpening }, { kind: 'group', batch: 'parallel' }, ...launch('research')],
    [...launch('render'), ...launch('verify')],
    [explore('research'), explore('render'), explore('verify')],
    [report('research'), { kind: 'prose', text: '窗口侧先确认了一个关键分界。首屏渲染和回归覆盖还在核对，等它们回来再把测点串起来。' }],
  ];
  const conclusion = merge('可以把首屏验证拆成三段：**创建窗口 → 展示首屏 → 输入器可用**。先在隔离的离屏环境跑一次冷启动和一次会话恢复，只比较各自路径的时间点；现有 Worker 握手指标仍单独记录。');
  if (scene === 'approval') return [...opening, [
    request('research', 'git log -3 --oneline -- apps/desktop/src/main/window-lifecycle.ts', '查看窗口生命周期文件的近期变更，区分恢复分支与冷启动。', '样例输出：近期条目涉及窗口恢复与窗口生命周期整理。'),
    request('verify', 'git diff --stat -- apps/desktop/e2e', '确认离屏验收目录的变动范围，再挑选回归入口。', '样例输出：改动范围限于桌面离屏验收目录。'),
  ], [report('render'), finish('render')], [report('verify'), finish('verify')], [finish('research')], conclusion];
  if (scene === 'failed') return [...opening,
    [retry('render', 1, 8, '等待首屏事件超时，地址已省略。')],
    [retry('render', 2, 12, '样例事件仍未到达，地址已省略。')],
    [exhausted('render', renderedTimeout), finish('render', 'failed', '未收到渲染端样例事件，无法核对首屏挂载。此任务没有执行构建或启动桌面。')],
    [report('verify'), finish('verify')], [finish('research')],
    merge('启动边界和回归范围可以先确认；**首屏挂载一项缺证据**，保持未验证。下次只补采隔离环境的渲染端事件。'),
  ];
  return [...opening, [finish('research')], [report('render')], [finish('render')],
    [report('verify')], [finish('verify')], conclusion];
}
