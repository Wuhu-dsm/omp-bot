/** 以定稿标称尺寸独立卡位置和样式，以实测同类区域卡像素；文案不同不解除门禁。 */
export const styles = ['backgroundColor', 'backgroundImage', 'borderRadius', 'borderTopWidth',
  'fontSize', 'fontWeight', 'color', 'position', 'visibility', 'display'];

const same = (name, selector, props = {}) => ({ name, selector, ...props });
const region = (name, limit, crop) => ({ name, limit, crop });
const popup = (selector, width, trigger) => [same('picker', selector, {
  expected: { width, borderRadius: '16px', borderTopWidth: '1px' }, match: ['backgroundColor', 'fontSize'],
}), same('trigger', trigger, { expected: { height: 30 } })];
const input = [same('composer', '.cp-wrap', { expected: { borderRadius: '24px', borderTopWidth: '1px' },
  match: ['x', 'width', 'bottom', 'backgroundColor'] }),
  same('editor', '.cp-editor', { match: ['width', 'height', 'borderRadius', 'backgroundColor'] }),
  same('send', '.cp-send', { expected: { width: 32, height: 32, borderRadius: '50%' }, match: ['x', 'bottom'] })];
const dockRadius = ({ height }) => height <= 660 ? '18px' : '22px';
const status = same('status', '#statusBar', { expected: { height: 26, x: 0, bottom: ({ height }) => height,
  width: ({ width }) => width }, match: ['backgroundColor'] });
const preview = [same('pane', '.pv-panel:visible', { expected: { right: ({ width }) => width,
  position: ({ narrow }) => narrow ? 'absolute' : 'static' }, match: ['x', 'y', 'width', 'height'] }),
  same('preview-header', '.pv-panel:visible .pv-head', { match: ['height', 'backgroundColor'] }),
  same('preview-modes', '.pv-panel:visible .pv-modes', { match: ['width', 'fontSize'] })];
const previewRow = (name, mark) => same(name, `.pv-panel:visible .pv-row[data-mark=${mark}]`, {
  match: ['height', 'fontSize', 'backgroundColor'],
});
const previewResult = same('preview-result', { prototype: '.pv-panel:visible .pv-code', desktop: '.pv-panel:visible .pv-result' }, {
  match: ['width', 'fontSize'],
});
const mixedFlow = '.mixed-flow';
const mixedGroup = `${mixedFlow} > .mixed-group:not([hidden], [inert])`;
const mixedTitle = `${mixedGroup} > .mixed-title`;
const mixedRow = `${mixedGroup} > .mixed-list > .tool-row:not([hidden], [inert])`;
const readRow = `${mixedRow}[data-tool=read] .tool-file-row`;
const commandRow = (tool, state) => `${mixedRow}[data-tool=${tool}][data-state=${state}]`;
const mixedBubble = same('bubble', { prototype: '.stream-user', desktop: '.stream-turn[data-latest] .stream-user' }, {
  expected: { borderRadius: '21px' }, match: ['right', 'fontSize'],
});
const firstProse = same('first-prose', `${mixedFlow} > .stream-prose`, { match: ['x', 'width', 'fontSize'] });
const groupTitle = (name, selector) => same(name, selector, {
  expected: { height: 34 }, match: ['x', 'width', 'fontSize', 'color'],
});
const readLine = (name, selector) => same(name, selector, {
  expected: { height: 34 }, match: ['x', 'fontSize'],
});
const commandDetail = (name, selector) => [
  same(name, `${selector} .tool-slide:not([inert]) .tool-detail`, { match: ['borderRadius', 'borderTopWidth'] }),
  same(`${name}-bar`, `${selector} .tool-slide:not([inert]) .tool-toolbar`, { match: ['height', 'fontSize'] }),
];

/** 裁剪只定义附加评分区：全窗差图与全窗统计始终使用所有像素。 */
export const contracts = {
  '01-titlebar': {
    notes: '不同项目名称；生产窗控接系统，原型仅演示。月面与 π 仍留在整窗统计中。',
    elements: [same('bar', '#titlebar', { expected: { x: 0, y: 0, height: 38, width: ({ width }) => width },
      match: ['backgroundColor', 'borderTopWidth'] }),
    same('prism', '.top-prism-beam', { expected: { y: 0, height: 2, width: ({ width }) => width }, match: ['backgroundImage'] }),
    same('brand', '#brandHomeBtn', { expected: { width: 28, height: 28 }, match: ['x', 'y'] }),
    same('win-controls', '.m2-win-controls', { expected: { width: 126, right: ({ width }) => width }, match: ['height', 'y'] })],
    regions: [region('bar', .13, [0, 0, 104, 38]), region('win-controls', .13), region('prism', .19)],
  },
  '02-sidebar-status': {
    notes: 'SDK 生成隔离会话，原型固定演示会话；行标题、时刻、PID 与内存百分比非静态基线。对齐新建按钮、菜单各行及底栏。',
    elements: [status, same('sidebar', '#sidebar', { expected: { x: 0, y: 38, width: ({ narrow }) => narrow ? 282 : 268 },
      match: ['height', 'backgroundColor'] }), same('new-chat', '#newChatBtn', { expected: { height: 36, x: 12 }, match: ['y', 'width', 'backgroundColor'] }),
    same('lamp', '.m2-session-row .status-lamp', { expected: { width: 7, height: 7 } }),
    same('context-menu', '.m2-action-menu', { expected: { width: 224 }, match: ['borderRadius', 'backgroundColor'] }),
    same('first-action', '.m2-action-menu .m2-menu-item', { expected: { height: 33 }, match: ['fontSize', 'borderRadius'] }),
    same('send-mode', '#sbSendModeBtn', { match: ['right', 'bottom', 'fontSize'] })],
    regions: [region('new-chat', .08), region('context-menu', .19, [0, 0, 224, 76]), region('send-mode', .12)],
  },
  '03-welcome': {
    notes: '已配置模型、项目名称与上下文数值可能不同。月面按同一时相采集，字标、雕塑舞台、输入器和发送按钮独立校验。',
    elements: [...input, same('moon', '#m2Window', { match: ['x', 'y', 'width', 'height'] }),
      same('sculpture', '#piHeroCanvas', { match: ['x', 'y', 'width', 'height'] }),
      same('wordmark', '.pi-sculpture-wordmark', { match: ['x', 'y', 'fontSize', 'fontWeight', 'color'] })],
    regions: [region('editor', .16), region('send', .15), region('wordmark', .17),
      region('moon', .08, ({ width, height }) => [width - 160, Math.round(height / 2), 140, 96])],
  },
  '03-project-picker': {
    notes: '项目列表来自隔离工作目录；原型有额外示例项目。搜索区和菜单贴靠位置保持一致。',
    elements: [...popup('.cp-menu-projects', 284, '#projectTrigger'), same('filter', '.cp-menu-projects .cp-filter', {
      expected: { height: 43 }, match: ['width', 'borderRadius'],
    })], anchor: 'left', regions: [region('picker', .13, [0, 0, 284, 46])],
  },
  '03-branch-picker': {
    notes: '原型允许演示切换和新建工作树；正式端只读临时仓库实际 Git 分支，未检出分支和创建工作树入口不执行。',
    elements: [...popup('.cp-menu-branches', 318, '#branchTrigger'), same('branch-heading', '.cp-menu-branches .cp-heading', {
      expected: { height: 32 }, match: ['fontSize'],
    })], anchor: 'left', regions: [region('branch-heading', .19)],
  },
  '03-model-picker': {
    notes: '正式端增加关闭、自动和手动模式，固定档取自模型。滑轨首末档对齐圆端，高档光点按统一减少动态设置采样。',
    elements: [...popup('.cp-menu-models', 328, '#modelTrigger'), same('track', '.cp-track', {
      match: ['width', 'height', 'backgroundColor', 'borderRadius'],
    }), same('knob', '.cp-knob', { match: ['width', 'height', 'borderRadius'] })],
    anchor: 'left', regions: [region('picker', .18), region('track', .18)],
  },
  '03-model-list': {
    notes: '提供商标签和模型数量取决于真实来源，本次只固定菜单宽度、搜索和列表表头。',
    elements: [...popup('.cp-menu-models', 328, '#modelTrigger'), same('model-search', '#modelSearch', { match: ['width', 'height', 'fontSize'] })],
    anchor: 'left', regions: [region('picker', .20, [0, 0, 328, 83])],
  },
  '03-permission-picker': {
    notes: '已确认差异：原型仍为旧权限示例，生产改为请求批准／免审批两档、后者默认且有勾；全量差图如实展示文案、图标与高度变化。',
    elements: popup('.cp-menu-permissions', 240, '#permissionTrigger'), anchor: 'right',
    regions: [region('picker', .24, [0, 0, 240, 38])],
  },
  '04-conversation': {
    notes: '生产模型端点按原型同一轮正文返回；生产虚拟列表仅有一轮，原型有历史样例。语法高亮、用量和时长来源不同。',
    elements: [same('bubble', '.stream-user', { expected: { borderRadius: '21px' }, match: ['right', 'width', 'height', 'fontSize'] }),
      same('prose', '.stream-prose', { match: ['x', 'y', 'width', 'fontSize'] }),
      same('snippet', '.stream-snippet', { match: ['width', 'borderRadius'] })],
    regions: [region('bubble', .16), region('prose', .20, [0, 0, 650, 78])],
  },
  '04-mixed-flow': {
    notes: '同样的两段正文与执行顺序；成功组默认收起，失败组默认展开。用时、项目路径和终态用量来自各自运行。',
    elements: [mixedBubble, firstProse, groupTitle('success-group', `${mixedTitle}[aria-expanded=false]`),
      groupTitle('failure-group', `${mixedTitle}:has(strong:visible)`),
      same('failure-count', `${mixedTitle} > strong:not([hidden])`, { match: ['height', 'fontSize', 'color'] }),
      same('failed-command', `${commandRow('bash', 'error')} .tool-summary`, { match: ['x', 'height', 'fontSize'] })],
    regions: [region('first-prose', .24, [0, 0, 540, 26]), region('success-group', .24, [0, 0, 360, 33]),
      region('failure-group', .24, [0, 0, 360, 33])],
    order: ['bubble', 'success-group', 'first-prose', 'failure-group', 'failed-command'],
  },
  '04-mixed-expanded': {
    notes: '点开成功组显示目录、文件片段、代码结构与命令；失败组手动收起后仍保留计数。',
    elements: [mixedBubble, firstProse, same('sentence', firstProse.selector, {
      textBounds: true, match: ['x', 'width', 'height', 'fontSize', 'color'],
    }), groupTitle('success-group', `${mixedTitle}[aria-expanded=true]`),
      readLine('first-tool', readRow),
      same('failure-count', `${mixedTitle}[aria-expanded=false] > strong:not([hidden])`, { match: ['height', 'fontSize', 'color'] })],
    regions: [region('sentence', .24), region('first-tool', .24, [0, 0, 280, 26])],
    order: ['bubble', 'success-group', 'first-tool', 'first-prose', 'failure-count'],
  },
  '05-tools-read-rows': {
    notes: '同一组显示目录、最短可区分的同名文件、结构、分段和网页；网页走回环 HTTP，具体主机和错误输出不同。',
    elements: [firstProse, groupTitle('read-group', `${mixedTitle}[aria-expanded=true]`),
      readLine('directory', `${readRow}:has(.tool-name:has-text("docs/"))`),
      readLine('full-file', `${readRow}:has(.tool-name:has-text("worker/package.json"))`),
      readLine('unverified-file', `${readRow}:has(.tool-name:has-text("desktop/package.json"))`),
      readLine('structure', `${readRow}:has(.tool-range:text-is(\"的代码结构\"))`)],
    regions: [region('directory', .24, [0, 0, 280, 26]), region('full-file', .24, [0, 0, 300, 26]),
      region('unverified-file', .24, [0, 0, 300, 26]), region('structure', .24, [0, 0, 300, 26])],
    order: ['first-prose', 'read-group', 'directory', 'full-file', 'unverified-file', 'structure'],
  },
  '05-tools-directory': {
    notes: '打开 docs/ 的当次清单；真实目录格式与样例文本不同，也不产生源文件行号和定位按钮。',
    elements: [...preview, previewResult], regions: [region('preview-header', .23)],
    order: ['preview-header', 'preview-modes', 'preview-result'],
  },
  '05-tools-structure': {
    notes: '同一文件的结构返回与正文片段分开。源代码长度、省略统计和结构渲染的文本格式来自各自夹具。',
    elements: [...preview, previewResult], regions: [region('preview-header', .23)],
    order: ['preview-header', 'preview-modes', 'preview-result'],
  },
  '05-tools-file': {
    notes: '按原型内容读取同名文件的两个已核实范围，仅点亮两段真实源行；正式端另显示请求选择器。',
    elements: [...preview, previewRow('preview-code', 'focus'),
      same('second-range', '.pv-panel:visible .pv-row[data-line=\"9\"][data-mark=focus]', { match: ['height', 'fontSize', 'backgroundColor'] })],
    // 两段分别比较完整的横向标记（含行号、代码与右侧底色），语法引擎不同，逐行原文另行核对。
    regions: [region('preview-header', .23), region('preview-code', .22), region('second-range', .22)],
  },
  '05-tools-diff': {
    notes: '在隔离目录按原型示例写入文件；高亮引擎不同，检查新增行底色、分栏/覆盖和预览表头。',
    elements: [...preview, previewRow('preview-code', 'add')],
    regions: [region('preview-header', .23), region('preview-code', .22, [0, 0, 300, 21])],
  },
  '05-tools-edit': {
    notes: '在隔离目录重现同一处一行改四行的 TypeScript 变更。比较预览框、表头、增删色层。',
    elements: [...preview, previewRow('preview-code', 'add'), previewRow('removed-line', 'remove')],
    regions: [region('preview-header', .23), region('preview-code', .22, [0, 0, 300, 21]),
      region('removed-line', .22, [0, 0, 300, 21])],
  },
  '05-tools-terminal': {
    notes: '展开同一条非零退出的 Bash 命令并检查真实失败结果；Bun 的版本、原生输出和项目路径不同。',
    elements: commandDetail('terminal', commandRow('bash', 'error')),
    regions: [region('terminal-bar', .22, [0, 0, 360, 32])],
  },
  '05-tools-eval': {
    notes: '实际执行相同的两种 Windows 路径解析，对比独立展开后的 Eval 详情及工具条。',
    elements: commandDetail('eval', commandRow('eval', 'done')),
    regions: [region('eval-bar', .22, [0, 0, 360, 32])],
  },
  '06-search': {
    notes: '同词「缓存」命中同主题正文；项目、文件、会话数量和时间来自各自数据。只给输入条稳定像素设低预算，所有结果仍入全幅差图。',
    elements: [same('search', '.search-panel', { expected: { width: ({ width }) => Math.min(680, width - 36) } }),
      same('search-bar', '.search-bar', { match: ['x', 'y', 'width', 'height', 'fontSize'] }),
      same('search-scope', '.search-scope', { match: ['x', 'y', 'width', 'height', 'borderRadius'] })],
    regions: [region('search-bar', .11)],
  },
  '07-resources': {
    notes: '原型是样例 PID／内存，正式为实际进程和采样值；标题、面板宽度和底栏锚定不因采样变化。',
    elements: [same('pool', '.pool-panel', { expected: { width: 458, x: 12, bottom: ({ height }) => height - 33,
      borderRadius: '16px' } }), same('pool-head', '.pool-head', { match: ['width', 'height', 'fontSize'] })],
    regions: [region('pool-head', .12)],
  },
  '08-settings': {
    notes: '使用独立设置原型的外观页；背后对话和会话清单不同，设置框、导航、主题控件按共享规范。',
    elements: [same('dialog', '#overlay[open]', { expected: { width: ({ narrow, width }) => narrow ? width - 20 : 1080,
      height: ({ narrow, height }) => narrow ? height - 20 : 684, borderRadius: ({ narrow }) => narrow ? '18px' : '24px' },
    match: ['x', 'y'] }), same('settings-rail', '.settings-sidebar', { match: ['x', 'y', 'width'] }),
    same('settings-close', '.settings-close', { expected: { width: 32, height: 32 }, match: ['x', 'y', 'borderRadius'] }),
    same('settings-search', '.settings-search', { match: ['height', 'borderRadius'] })],
    regions: [region('settings-search', .12), region('settings-rail', .15, [0, 0, 175, 112])],
  },
  '09-dock': {
    notes: '原型审批样例有四档；SDK 只展示实际提供的授权范围，标题、项目路径和背景历史不同。停驻卡、待发和输入器顺序及主题外形独立断言。',
    elements: [...input, same('request', '.qa-card[data-prompt=approval]', { expected: { borderRadius: dockRadius },
      match: ['x', 'width', 'backgroundColor', 'fontSize'] }), same('request-header', '.qa-head', { match: ['width'] }),
    same('submit', '.qa-commit', { match: ['height', 'borderRadius'] }), same('queue', '#dockQueue', { match: ['x', 'width', 'bottom'] })],
    regions: [region('request-header', .23), region('queue', .23), region('editor', .18)], order: ['request', 'queue', 'composer'],
  },
  '09-question': {
    notes: '正式端通过 SDK Ask 显示真实多题卡；原型用展示题目，宽度、行高、作答顺序和底部停驻位置一致。',
    elements: [...input, same('request', '.qa-card[data-prompt=ask]', { expected: { borderRadius: dockRadius }, match: ['x', 'width', 'backgroundColor'] }),
      same('request-header', '.qa-head', { match: ['width'] }), same('answer-row', '.qa-row', { match: ['height', 'borderRadius'] })],
    regions: [region('request-header', .23), region('answer-row', .20), region('editor', .18)], order: ['request', 'composer'],
  },
};

/** 对仅用于对齐的裁剪区做视口相交，避免越界读取或零像素视作通过。 */
export function cropBox(box, crop, { width, height }) {
  const [dx, dy, w, h] = typeof crop === 'function' ? crop({ width, height }) : crop ?? [0, 0, box.width, box.height];
  const x = Math.max(0, Math.ceil(box.x + dx));
  const y = Math.max(0, Math.ceil(box.y + dy));
  const right = Math.min(width, Math.floor(box.x + Math.min(dx + w, box.width)));
  const bottom = Math.min(height, Math.floor(box.y + Math.min(dy + h, box.height)));
  if (right - x < 5 || bottom - y < 1) throw new Error(`评分区未进入可见窗口：${JSON.stringify(box)}`);
  return { x, y, width: right - x, height: bottom - y };
}

/** 几何误差按 CSS 像素计；颜色和字号不套用像素阈值。 */
export function geometryProblems(contract, reference, product, viewport) {
  const problems = [];
  const assertNear = (name, actual, expected, tolerance = 1) => {
    if (typeof actual === 'number' && typeof expected === 'number' ? Math.abs(actual - expected) > tolerance : actual !== expected) {
      problems.push(`${name}: ${actual}，预期 ${expected}`);
    }
  };
  for (const { name, expected = {}, match = [], tolerance = 3 } of contract.elements) {
    for (const [key, value] of Object.entries(expected)) {
      const target = typeof value === 'function' ? value(viewport) : value;
      assertNear(`原型/${name}.${key}`, reference[name][key], target);
      assertNear(`正式/${name}.${key}`, product[name][key], target);
    }
    for (const key of match) assertNear(`成对/${name}.${key}`, product[name][key], reference[name][key], tolerance);
  }
  for (const [name, data] of [['原型', reference], ['正式', product]]) {
    if (contract.anchor) {
      const { picker, trigger } = data;
      const target = contract.anchor === 'left' ? trigger.x : trigger.right - picker.width;
      assertNear(`${name}/菜单贴靠横坐标`, picker.x, Math.max(10, Math.min(target, viewport.width - 10 - picker.width)), 3);
      assertNear(`${name}/菜单距触发器`, trigger.y - picker.bottom, 7, 2);
    }
    for (let i = 1; i < (contract.order?.length ?? 0); i++) {
      const above = contract.order[i - 1];
      const below = contract.order[i];
      if (data[above].bottom > data[below].y + 1) problems.push(`${name}/${above} 未停驻在 ${below} 上方`);
    }
  }
  return problems;
}
