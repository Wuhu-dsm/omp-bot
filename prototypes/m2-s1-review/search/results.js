/** 统一搜索本地记录。结果提供执行意图，不在此层修改会话或偏好。 */
window.reviewSearchResults = (() => {
  const scopes = {
    all: ['全部', 'layers', '搜索会话、文件或操作…'],
    sessions: ['会话', 'message', '搜索会话标题或正文…'],
    actions: ['操作', 'terminal', '搜索快捷操作…'],
    files: ['文件', 'file', '搜索文件名或路径…'],
    projects: ['项目', 'folder', '搜索项目…'],
    settings: ['设置', 'settings', '搜索设置…'],
  };
  const names = { sessions: '最近会话', files: '最近文件', actions: '快捷操作' };
  const limits = { sessions: 5, files: 2, actions: 2 };
  const supportsProject = scope => ['all', 'sessions', 'files'].includes(scope);

  /** 文件只读取已知快照的路径，正文查询只匹配会话。 */
  function groups(api, { scope, project, query }) {
    const found = value => value.toLowerCase().includes(query);
    const within = item => !project || item.project === project;
    const items = {
      sessions() {
        return api.sessions.filter(within)
          .filter(s => !query || [s.title, s.project, s.body].some(found))
          .map(s => ({
            title: s.title, icon: 'message', tail: s.updated, detail: project ? '' : s.project,
            body: query && found(s.body) ? s.body : '', run: () => api.jump(s.id),
          }));
      },
      actions() {
        return api.actions().filter(a => found(a.label) || (a.key && found(a.key)))
          .map(a => ({ title: a.label, icon: a.icon, keys: a.key, run: a.run }));
      },
      files() {
        const path = query.replaceAll('\\', '/');
        return api.files.filter(within).filter(({ file }) => file.path.toLowerCase().includes(path))
          .map(({ file, project }) => {
            const { mark, name, language } = api.fileInfo(file.path);
            const dir = file.path.slice(0, -name.length).replace(/\/$/, '');
            return { title: name, detail: dir || project, path: file.path, mark, language, run: () => api.openFile(file) };
          });
      },
      projects() {
        const projects = new Map();
        for (const s of api.sessions) projects.set(s.project, (projects.get(s.project) || 0) + 1);
        return [...projects].filter(([name]) => found(name)).map(([title, count]) => ({
          title, icon: 'folder', tail: `${count} 个会话`, project: title,
        }));
      },
      settings() {
        return api.settings.filter(s => found(s.label) || s.choices.some(found))
          .map(s => ({ title: s.label, detail: s.choices.join(' / '), icon: s.icon, run: () => api.openSetting(s.key) }));
      },
    };
    const home = scope === 'all' && !query && !project;
    const order = scope !== 'all' ? [scope] : home ? ['actions', 'sessions', 'files']
      : project ? ['sessions', 'files'] : ['sessions', 'files', 'projects', 'actions', 'settings'];
    return order.flatMap(id => {
      const all = items[id]();
      if (!all.length) return [];
      const title = (!query && names[id]) || scopes[id][0];
      return [{ id, title, rows: home ? all.slice(0, limits[id]) : all, total: all.length }];
    });
  }

  /** 先按字面分出匹配片段，再逐段转义，避免标点参与正则或标签解析。 */
  function highlight(text, query, escape) {
    if (!query) return escape(text);
    const lower = text.toLowerCase();
    let result = '';
    let start = 0;
    let i = lower.indexOf(query);
    while (i !== -1) {
      result += escape(text.slice(start, i));
      start = i + query.length;
      result += '<mark>' + escape(text.slice(i, start)) + '</mark>';
      i = lower.indexOf(query, start);
    }
    return result + escape(text.slice(start));
  }

  /** 长文本在命中点附近截断，窄窗仍能看见关键词。 */
  function excerpt(text, query, context) {
    if (!query) return text;
    const index = text.toLowerCase().indexOf(query);
    if (index <= context) return text;
    const start = Math.max(index - context, text.lastIndexOf('。', index - 1) + 1);
    return '…' + text.slice(start);
  }

  function row(api, item, index, type, query, narrow) {
    if (type === 'files') query = query.replaceAll('\\', '/');
    const mark = text => highlight(text, query, api.escape);
    const folder = type === 'sessions' && item.detail;
    const detail = item.detail && excerpt(item.detail, query, narrow ? 4 : 22);
    const snippet = item.body && excerpt(item.body, query, narrow ? 7 : 27);
    const pathMatch = type === 'files' && query.includes('/');
    const title = excerpt(pathMatch ? item.path : item.title, query, narrow ? 5 : 25);
    return `<div class="search-row" role="option" id="search-result-${index}" aria-selected="false" data-index="${index}">
      ${item.mark || api.icon(item.icon, 16)}
      <div class="search-content">
        <div class="search-title">
          <strong>${mark(title)}</strong>
          ${detail && !pathMatch ? `<span class="search-detail">${folder ? api.icon('folder', 13) : ''}<span>${mark(detail)}</span></span>` : ''}
        </div>
        ${snippet ? `<div class="search-snippet">${mark(snippet)}</div>` : ''}
      </div>
      ${item.keys ? `<kbd>${mark(item.keys)}</kbd>` : ''}
      ${item.tail ? `<span class="search-time">${api.escape(item.tail)}</span>` : ''}
    </div>`;
  }

  return { scopes, supportsProject, groups, row };
})();
