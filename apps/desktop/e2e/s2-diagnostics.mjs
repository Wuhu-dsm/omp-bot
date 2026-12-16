/** 失败现场只保留技术分类和固定枚举，不保存模型、参数、审批或错误载荷。 */
const workerKinds = new Set(['edit_committed', 'agent_start', 'turn_start', 'message_start', 'message_delta', 'message_end',
  'tool_start', 'tool_update', 'tool_end', 'turn_end', 'agent_end', 'ui_cancelled', 'subagent', 'session_title',
  'jobs_changed', 'services_changed', 'notice', 'error']);
const hostKinds = new Set(['session_event', 'ui_request', 'ui_response', 'tab_status', 'tab_crashed', 'tab_removed',
  'tab_closed', 'workspace_changed']);
const childKinds = new Set(['start', 'message', 'tool', 'retry', 'retry-recovered', 'retry-failed', 'handoff', 'stopping', 'finish', 'update']);
const uiMethods = new Set(['select', 'confirm', 'input', 'editor', 'form', 'notify', 'setStatus']);
const technicalName = value => typeof value === 'string' && /^[a-z][a-z0-9_]{0,35}$/i.test(value);
const unique = values => [...new Set(values)].sort();

/** 仅发布首个业务场景栈行号及白名单错误分类。 */
export function failureKind(error) {
  const location = typeof error?.stack === 'string' ? error.stack.split('\n').flatMap(line => {
    const frame = /^\s+at\b.*?\b(s2-[a-z-]+\.mjs:\d+:\d+)/.exec(line)?.[1];
    return frame ? [frame] : [];
  }) : [];
  const source = location.find(frame => !/^s2-(?:profile|drive|live|diagnostics)\.mjs:/.test(frame)) ?? location[0];
  const message = typeof error?.message === 'string' ? error.message : '';
  const category = /strict mode violation|resolved to \d+ elements/i.test(message) ? '定位器不唯一' :
    /^locator\.[\w]+: Timeout|waiting for locator/i.test(message) && /timeout/i.test(message) ? '定位器超时' :
    error?.name === 'TimeoutError' || /^.*: Timeout \d+ms exceeded/.test(message) ? '操作超时' :
    /^(?:page|electronApplication|locator)\.evaluate(?:Handle|All)?:/i.test(message) ? '页面/宿主评估失败' :
    /^locator\.[\w]+:/i.test(message) ? '定位器操作失败' :
    /target page, context or browser has been closed/i.test(message) ? '页面已关闭' :
    error?.name === 'TypeError' ? '类型错误' : error?.name === 'AssertionError' || error?.constructor?.name === 'GateError' ?
      '场景断言不成立' : '未分类错误';
  return { source, category };
}

/** 只读采样并在普通失败中标明能否捕获现场；凭据或原生确认场景拒绝截图。 */
export async function sampleFailure(win, safetyRequired) {
  const rows = win.events;
  const tools = unique(rows.flatMap(row => [row.event?.toolName, row.event?.subagent?.toolName, row.request?.meta?.toolName]
    .filter(technicalName)));
  const diagnostic = { tools, childKinds: unique(rows.map(row => row.event?.subagent?.kind).filter(kind => childKinds.has(kind))),
    uiMethods: unique(rows.map(row => row.request?.method ?? row.response?.method).filter(method => uiMethods.has(method))),
    recent: rows.slice(-20).map(row => row.kind === 'session_event' ? (workerKinds.has(row.event?.type) ? row.event.type : '其他内核事件') :
      hostKinds.has(row.kind) ? row.kind : '其他宿主事件'),
    errors: { failedTools: rows.filter(row => row.event?.type === 'tool_end' && row.event?.isError).length,
      failedMessages: rows.filter(row => row.event?.type === 'message_end' && row.event?.payload?.error).length,
      crashes: rows.filter(row => row.kind === 'tab_crashed').length }, screenshot: '未捕获' };
  if (safetyRequired || win.page.isClosed()) return diagnostic;
  try {
    const frame = await win.page.evaluate(async () => {
      const shown = node => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
      const dialogs = [...document.querySelectorAll('dialog[open], [role=dialog], [role=alertdialog]')].filter(shown);
      const safeLabels = ['设置', '全局搜索', '审批', '提问'];
      return { tabs: (await window.ompDesktop.host.listTabs()).length,
        dialogs: dialogs.map(node => node.getAttribute('aria-label')).map(label => safeLabels.includes(label) ? label : label ? '[REDACTED]' : null),
        sensitive: [...document.querySelectorAll('input[type=password], [data-provider-answer], .provider-login')].some(shown) };
    });
    diagnostic.tabs = frame.tabs;
    diagnostic.dialogs = frame.dialogs;
    diagnostic.screenshot = frame.sensitive ? '敏感输入，未捕获' : '允许';
  } catch { diagnostic.dom = '现场不可读'; }
  return diagnostic;
}
