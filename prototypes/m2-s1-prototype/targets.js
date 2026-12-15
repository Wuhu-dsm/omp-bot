/** 新建页的目标选择。浏览器只读目录元数据，分支与工作树的操作仅更新本页。 */
window.createOmpTargets = function createOmpTargets(workspaces, preview, notify, update) {
  const { icon, esc, label, option, search, button, open } = window.OmpPickers;
  const hosts = [
    { id: 'local', name: '本机', icon: 'monitor' },
    { id: 'dev', name: '开发机', icon: 'server' },
  ];
  const projects = workspaces.map(ws => ({ ...ws, host: 'local' }));
  projects[0].git = preview.git === undefined ? {
    head: 'dev',
    branches: ['dev', 'main', 'docs/omp-command-parity', 'feat/adr-003-native-tools-journal', 'fix/issues-2-3-model-restore'],
    trees: ['prototype_dynamic_ui_streaming', 'start_s1_prototype', 'determine_next_steps'],
  } : preview.git;
  projects[1].git = { head: 'main', branches: ['main', 'release', 'fix/payment-retry'], trees: ['risk-review'] };
  projects.push(
    { id: 'notes', name: '项目资料', cwd: 'D:\\Projects\\项目资料', host: 'local' },
    { id: 'dev-api', name: 'api-service', cwd: '/srv/api-service', host: 'dev',
      git: { head: 'main', branches: ['main', 'dev'], trees: [] } },
    { id: 'dev-doc', name: '开发文档', cwd: '/srv/docs', host: 'dev' },
  );
  for (const host of hosts) projects.push({ id: `none-${host.id}`, host: host.id, name: '不选项目', cwd: '' });
  let host = hosts[0], project = projects[0], branch = project.git?.head, tree = '', isolated = false;
  const byHost = () => projects.filter(p => p.host === host.id);
  const gitText = () => tree || branch || '当前分支';
  function select(next, refresh = false) {
    if (next.id === project.id && !refresh) return;
    project = next;
    branch = project.git?.head;
    tree = '';
    isolated = false;
    update();
  }

  /** 收集选定仓库的本地分支，兼容没有提交的初始分支及独立工作树的 .git 文件。 */
  async function readGit(dir) {
    let git;
    try {
      git = await dir.getDirectoryHandle('.git');
    } catch (err) {
      if (err.name === 'NotFoundError') return null;
      if (err.name === 'TypeMismatchError') return { head: '当前工作树', branches: ['当前工作树'], trees: [] };
      throw err;
    }
    async function text(parent, name) {
      try { return await (await (await parent.getFileHandle(name)).getFile()).text(); }
      catch (err) { if (err.name === 'NotFoundError') return ''; throw err; }
    }
    const head = (await text(git, 'HEAD')).trim();
    if (!head) return null;
    const current = head.startsWith('ref: refs/heads/') ? head.replace('ref: refs/heads/', '') : head.slice(0, 8);
    const refs = new Set([current]);
    const trees = [];
    async function visit(folder, prefix = '') {
      for await (const [name, handle] of folder) {
        if (handle.kind === 'directory') await visit(handle, `${prefix}${name}/`);
        else if (!name.endsWith('.lock')) refs.add(prefix + name);
      }
    }
    for (const match of (await text(git, 'packed-refs')).matchAll(/^[a-f\d]+ refs\/heads\/(.+)$/gm)) refs.add(match[1]);
    for (const name of ['refs', 'worktrees']) {
      try {
        const folder = await git.getDirectoryHandle(name);
        if (name === 'refs') await visit(await folder.getDirectoryHandle('heads'));
        else for await (const [key, handle] of folder) if (handle.kind === 'directory') trees.push(key);
      } catch (err) { if (err.name !== 'NotFoundError') throw err; }
    }
    return { head: current, branches: [...refs], trees };
  }
  async function pick() {
    if (!window.showDirectoryPicker) return notify('请在本机 Chrome 或 Edge 中打开目录');
    try {
      const dir = await window.showDirectoryPicker({ mode: 'read' });
      const git = await readGit(dir);
      host = hosts[0];
      for (const item of projects) {
        if (item.handle && await item.handle.isSameEntry(dir)) {
          item.git = git;
          select(item, true);
          return;
        }
      }
      const next = { name: dir.name, cwd: dir.name, host: host.id, id: `picked-${projects.length}`, git, handle: dir };
      projects.push(next);
      select(next);
    } catch (err) {
      if (err.name !== 'AbortError') notify('无法读取此目录，请检查访问权限');
    }
  }

  function chooseHost(anchor) {
    open(anchor, hosts.map(h => option(h.id, h.name, host === h, h.icon)).join(''), 'host', key => {
      if (host.id === key) return;
      host = hosts.find(h => h.id === key);
      select(byHost()[0]);
    });
  }
  function chooseProject(anchor) {
    const items = byHost();
    const empty = items.find(p => !p.cwd);
    const panel = open(anchor, `${search('projectSearch', '搜索项目')}<div class="cp-list"></div>
      <div class="cp-foot">${host.id === 'local' ? option('pick', '打开文件夹…', false, 'folderPlus') : ''}
      ${option(empty.id, empty.name, project === empty, 'none')}</div>`, 'projects', key => {
      if (key === 'pick') return pick();
      select(items.find(p => p.id === key));
    });
    if (!panel) return;
    const input = panel.querySelector('input');
    function filter() {
      const query = input.value.toLowerCase().trim();
      const results = items.filter(p => p.cwd && `${p.name} ${p.cwd}`.toLowerCase().includes(query));
      panel.querySelector('.cp-list').innerHTML = results.map(p => {
        const duplicate = items.some(other => p !== other && p.name === other.name);
        return option(p.id, p.name, p === project, 'folder', duplicate ? p.cwd : '');
      }).join('') || '<p>没有匹配的项目</p>';
    }
    input.oninput = filter;
    filter();
  }
  function chooseBranch(anchor) {
    const { branches, trees } = project.git;
    const panel = open(anchor, `<div class="cp-heading">${icon('folder')}${label(project.name)}</div>
      <div class="cp-list cp-refs">
        ${branches.map((b, i) => option(`b${i}`, b, !tree && b === branch, 'branch')).join('')}
      </div>
      <div class="cp-divider"></div>
      ${option('new', '使用新工作树', isolated, 'tree', '保留当前目录的改动')}
      ${trees.length ? `<div class="cp-divider"></div><div class="cp-heading">已有工作树</div>
        <div class="cp-list cp-trees">${trees.map((t, i) => option(`t${i}`, t, tree === t, 'tree')).join('')}</div>` : ''}`,
      'branches', key => {
      tree = key.startsWith('t') ? trees[Number(key.slice(1))] : '';
      if (key.startsWith('b')) branch = branches[Number(key.slice(1))];
      if (key === 'new') isolated = !isolated;
      if (tree) isolated = false;
      update();
    });
    panel?.querySelector('.cp-list [aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }
  function markup() {
    const control = (id, hint, symbol, text, extra = '') => button(id, hint,
      `${icon(symbol)}${label(text)}${extra}${icon('down')}`);
    return `<div class="cp-targets">
      ${control('hostTrigger', '选择主机', host.icon, host.name)}
      ${control('projectTrigger', '选择项目', project.cwd ? 'folder' : 'none', project.name)}
      ${project.git ? control('branchTrigger', '选择分支与工作树', tree || isolated ? 'tree' : 'branch', gitText(),
        isolated ? '<span class="cp-detail">· 新工作树</span>' : '') : ''}
    </div>`;
  }
  function bind(root) {
    const link = (id, title, action) => {
      const anchor = root.querySelector(`#${id}`);
      if (!anchor) return;
      anchor.title = title;
      anchor.onclick = () => action(anchor);
    };
    link('hostTrigger', host.name, chooseHost);
    link('projectTrigger', project.cwd || project.name, chooseProject);
    link('branchTrigger', gitText() + (isolated ? ' · 新工作树' : ''), chooseBranch);
  }
  return {
    markup, bind, pick,
    get project() { return project; },
    snapshot: () => ({ host: host.name, project: project.name, branch, tree, isolated }),
  };
};
