import type { AstEditToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/ast-edit';
import type { EditToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/edit';
import type { LspToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/lsp';
import type { TodoToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/todo';
import type { SearchResultDetails } from '@oh-my-pi/pi-coding-agent/web/search/types';
import type { ToolEventPayload } from '@omp-bot/protocol';
import { projectAstEdit, projectEditFiles } from './specialized-changes.ts';
import { projectSearch, safeCaption } from './specialized-search.ts';

type Sanitize = (text: string) => string;

function projectLsp(payload: ToolEventPayload, details: LspToolDetails | undefined, sanitize: Sanitize) {
  const action = safeCaption(details?.action, sanitize);
  if (action && details) {
    const request = details.request;
    const line = request?.line;
    payload.presentation = { kind: 'lsp', action, server: safeCaption(details.serverName, sanitize),
      file: safeCaption(request?.file, sanitize), line: line !== undefined && Number.isInteger(line) && line > 0 ? line : undefined,
      symbol: safeCaption(request?.symbol, sanitize) };
  }
  // SDK 语言服务失败有时只设 details.success，并未设置 AgentToolResult.isError。
  return details?.success === false;
}

function projectTodo(payload: ToolEventPayload, details: TodoToolDetails | undefined, sanitize: Sanitize) {
  if (!Array.isArray(details?.phases)) return;
  const items: Array<{text: string; state: TodoToolDetails['phases'][number]['tasks'][number]['status']; phase: string}> = [];
  let total = 0, completed = 0;
  for (const { name, tasks } of details.phases) {
    if (!tasks.length) continue;
    const phase = items.length < 30 ? safeCaption(name, sanitize) ?? '' : '';
    for (const task of tasks) {
      total++;
      if (task.status === 'completed') completed++;
      if (items.length >= 30) continue;
      const text = safeCaption(task.content, sanitize);
      if (text) items.push({ text, phase, state: task.status });
    }
  }
  payload.presentation = { kind: 'todo', total, completed, items };
}

function projectWeb(payload: ToolEventPayload, details: SearchResultDetails | undefined, sanitize: Sanitize) {
  if (details?.error) return true;
  const response = details?.response;
  if (!response || !Array.isArray(response.sources)) return false;
  const seen = new Set<string>();
  const sources: Array<{ title: string; host: string }> = [];
  for (const entries of [response.sources, response.citations ?? []]) {
    for (const source of entries) {
      const url = URL.parse(source.url);
      if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) continue;
      url.hash = '';
      if (seen.has(url.href)) continue;
      seen.add(url.href);
      if (sources.length < 15) {
        const host = url.hostname;
        sources.push({ title: safeCaption(source.title, sanitize) ?? host, host });
      }
    }
  }
  payload.presentation = { kind: 'web_search', provider: safeCaption(response.provider, sanitize), total: seen.size, sources };
  return false;
}

/** 按真实 SDK 工具名投影终态。布尔值只代表工具自己报告的结构化失败。 */
export function projectSpecialized(payload: ToolEventPayload, name: string, details: unknown, failed: boolean, sanitize: Sanitize): boolean {
  switch (name) {
    case 'edit':
    case 'apply_patch': projectEditFiles(payload, details as EditToolDetails | undefined, failed, sanitize); break;
    case 'ast_edit': if (!failed) projectAstEdit(payload, details as AstEditToolDetails | undefined, sanitize); break;
    case 'grep':
    case 'glob':
    case 'ast_grep': return !failed && projectSearch(payload, name, details, sanitize);
    case 'lsp': return projectLsp(payload, details as LspToolDetails | undefined, sanitize);
    case 'todo': projectTodo(payload, details as TodoToolDetails | undefined, sanitize); break;
    case 'web_search': return !failed && projectWeb(payload, details as SearchResultDetails | undefined, sanitize);
  }
  return false;
}
