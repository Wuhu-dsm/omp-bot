import type { ToolPresentation, ToolTodoItem } from '@omp-bot/protocol';
import { SPECIALIZED_LIST_CLASS, SPECIALIZED_NOTE_CLASS, SPECIALIZED_PATH_CLASS } from './styles';

const taskState: Record<ToolTodoItem['state'], string> = {
  pending: '待处理', in_progress: '进行中', completed: '已完成', abandoned: '已放弃',
};

type Result = Exclude<ToolPresentation, {kind: 'changes'}>;

/** 紧凑行只使用 SDK 提供的计数；失败及不完整的空页不会变成“未找到”。 */
export function resultCount(fact: Result | undefined, failed: boolean) {
  if (!fact) return;
  switch (fact.kind) {
    case 'glob':
    case 'grep':
    case 'ast_grep': {
      const count = fact.kind === 'glob' ? fact.fileCount : fact.matches;
      if (count === undefined || (count === 0 && (failed || fact.partial))) return;
      if (count === 0) return fact.kind === 'glob' ? '未找到文件' : '未找到匹配';
      return fact.kind === 'glob' ? `${count} 个文件` : `${count} 处匹配`;
    }
    case 'todo': return fact.total ? `${fact.completed} / ${fact.total} 已完成` : failed ? undefined : '暂无任务';
    case 'web_search': return fact.total ? `${fact.total} 个来源` : failed ? undefined : '暂无可显示的来源';
  }
}

/** 专项摘要不插入 HTML 或异步访问外链；准确的行级输出留在原文。 */
export function ResultDetails({ fact }: { /** 本次调用的原生事实。 */ fact: Result }) {
  switch (fact.kind) {
    case 'glob':
    case 'grep':
    case 'ast_grep': return <>
      {fact.scope && <p className={SPECIALIZED_NOTE_CLASS}>范围 <bdi>{fact.scope}</bdi>
        {fact.kind !== 'glob' && fact.fileCount !== undefined ? ` · ${fact.fileCount} 个文件` : ''}</p>}
      {fact.files.length > 0 && <ul className={SPECIALIZED_LIST_CLASS} aria-label="匹配位置">
        {fact.files.map(({ path, matches }, index) => <li key={index}>
          <bdi className={SPECIALIZED_PATH_CLASS}>{path}</bdi>
          {matches !== undefined && <span>{matches} 处匹配</span>}
        </li>)}
      </ul>}
      {fact.fileCount !== undefined && fact.fileCount > fact.files.length &&
        <p className={SPECIALIZED_NOTE_CLASS}>这里只列出前 {fact.files.length} 个文件，详见原文。</p>}
    </>;
    case 'lsp': return fact.server && <p className={SPECIALIZED_NOTE_CLASS}>语言服务 <bdi>{fact.server}</bdi></p>;
    case 'todo': return <>
      {fact.items.length > 0 && <ul className={SPECIALIZED_LIST_CLASS} aria-label="任务进度">
        {fact.items.map(({ text, phase, state }, index) => <li key={index} data-task-state={state}>
          <bdi>{text}</bdi><span>{phase && <bdi>{phase} · </bdi>}{taskState[state]}</span>
        </li>)}
      </ul>}
      {fact.total > fact.items.length && <p className={SPECIALIZED_NOTE_CLASS}>仅列出前 {fact.items.length} 项任务</p>}
    </>;
    case 'web_search': return <>
      {fact.provider && <p className={SPECIALIZED_NOTE_CLASS}>搜索服务 <bdi>{fact.provider}</bdi></p>}
      {fact.sources.length > 0 && <ul className={SPECIALIZED_LIST_CLASS} aria-label="网页来源">
        {fact.sources.map(({ title, host }, index) => <li key={index}><bdi>{title}</bdi><span>{host}</span></li>)}
      </ul>}
      {fact.total > fact.sources.length && <p className={SPECIALIZED_NOTE_CLASS}>仅列出前 {fact.sources.length} 个来源</p>}
    </>;
  }
}
