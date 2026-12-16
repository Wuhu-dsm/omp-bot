/** 对话流工具行。只处理一个调用的表现和操作，父层管理事件顺序与整轮收起。 */
window.toolRows = (() => {
  const { icon, fileInfo, highlight, escape, action, copy } = window.toolSurface;
  const verbs = {
    read: ['正在读取', '已读取', '读取失败'],
    write: ['正在创建', '已创建', '创建失败'],
    edit: ['正在编辑', '已编辑', '编辑失败'],
    bash: ['正在运行', '已运行', '已运行'],
    eval: ['正在执行', '已执行', '已执行'],
  };
  const activity = '<span class="tool-activity" aria-hidden="true"></span>';
  /** 读取句子本身是预览入口，目标和结果分开排版。 */
  function readRow(row, file, show) {
    const info = fileInfo(file.path);
    const mark = file.directory ? icon('folder', 16) : file.web ? icon('panels', 16) : info.mark;
    const ranges = file.ranges || [[file.from, file.to]];
    const suffix = file.directory ? '' : file.suffix || `的第 ${ranges.map(([a,b]) => a === b ? a : a + '–' + b).join('、')} 行`;
    const title = file.path + (file.note ? ' · ' + file.note : '');
    row.innerHTML = `<div class="tool-file-row"><button class="tool-file tool-read" title="${escape(title)}">
      ${mark}<span class="tool-verb"></span><span class="tool-name">${escape(file.short || info.name)}</span>
      <span class="tool-range"></span></button>${activity}</div>`;
    const target = row.querySelector('button');
    target.dataset.source = file.directory ? 'directory' : file.web ? 'web' : 'file';
    target.onclick = () => show(file, 'file', target);
    return { state(status) {
      target.disabled = status === 'running';
      if (status !== 'done') return;
      row.querySelector('.tool-verb').textContent = file.directory ? '浏览了目录' : file.note && file.suffix === '的代码结构'
        ? '浏览了' : file.web || file.result ? '查看了' : '读取了';
      row.querySelector('.tool-range').textContent = suffix;
    } };
  }

  function fileRow(row, file, show) {
    const { name, mark, language } = fileInfo(file.path);
    const path = escape(file.path);
    const change = file.added !== undefined;
    const range = file.from ? `#L${file.from}${file.from === file.to ? '' : '-' + file.to}` : '';
    row.innerHTML = `<div class="tool-file-row">
      <span class="tool-verb"></span>
      <button type="button" class="tool-file" data-language="${escape(language)}"
        aria-label="预览 ${path}${change ? '' : range}" title="${path}${change ? '' : range}">
        ${mark}<span class="tool-name">${escape(name)}</span>
        ${change ? '' : `<span class="tool-range">${range}</span>`}
      </button>
      ${change ? `<button type="button" class="tool-changes" title="查看本次差异"
        aria-label="查看 ${escape(name)} 的差异，新增 ${file.added} 行，删除 ${file.removed} 行">
        <span class="tool-add">+${file.added}</span><span class="tool-remove">-${file.removed}</span>
      </button>` : ''}
      ${activity}<span class="tool-problem" hidden>${icon('failed', 15)}<span></span></span>
    </div>`;
    const target = row.querySelector('.tool-file');
    const counts = row.querySelector('.tool-changes');
    const problem = row.querySelector('.tool-problem');
    target.onclick = () => show(file, 'file', target);
    if (counts) counts.onclick = () => show(file, 'diff', counts);
    return {
      state(status, result) {
        target.disabled = status !== 'done';
        if (counts) counts.hidden = target.disabled;
        problem.hidden = status !== 'error';
        problem.querySelector('span').textContent = status === 'error' ? result.text || '' : '';
      },
    };
  }

  /** 命令和代码共用摘要，可分别复制输入与输出。显示层永远不执行收到的代码。 */
  function commandRow(row, event) {
    const { payload: data, toolName } = event;
    const shell = toolName === 'bash';
    const input = shell ? data.command : data.code;
    const language = shell ? 'bash' : data.language || 'javascript';
    const title = data.summary || data.title || input.split('\n')[0];
    const context = shell ? data.cwd : window.streamVendors.hljs.getLanguage(language)?.name || language;
    const id = row.id + '-detail';
    row.innerHTML = `<div class="tool-execution">
      <button type="button" class="tool-summary" title="${shell ? 'Bash' : 'Eval'} · ${escape(title)}" aria-expanded="false" aria-controls="${id}">
        <span class="tool-verb"></span>${icon(shell ? 'terminal' : 'braces', 15)}
        <span class="tool-title">${escape(title)}</span>
        ${icon('chevron-right', 14)}${activity}<span class="tool-exit"></span>
      </button>
      <div class="tool-slide" id="${id}" inert><div>
        <div class="tool-detail tool-syntax">
          <div class="tool-toolbar">
            ${icon(shell ? 'terminal' : 'braces', 15)}<strong>${shell ? 'Bash' : 'Eval'}</strong>
            <span dir="auto">${escape(context || '')}</span>
            <time></time>${action(shell ? '复制命令' : '复制代码', 'copy', 'data-copy="input"')}
          </div>
          <pre class="tool-input" tabindex="0"><code>${highlight(input, language)}</code></pre>
          <div class="tool-output-wrap">
            <pre class="tool-output" tabindex="0" aria-label="执行输出"></pre>
            ${action('复制输出', 'copy', 'data-copy="output"')}
          </div>
        </div>
      </div></div>
    </div>`;
    const summary = row.querySelector('.tool-summary');
    const step = row.querySelector('.tool-slide');
    const exit = row.querySelector('.tool-exit');
    const elapsed = row.querySelector('time');
    const output = row.querySelector('.tool-output');
    const outputCopy = row.querySelector('[data-copy=output]');
    const inputCopy = row.querySelector('[data-copy=input]');
    copy(inputCopy, () => input);
    copy(outputCopy, () => output.textContent);

    function overflow() {
      output.parentElement.toggleAttribute('data-more', output.scrollHeight - output.clientHeight - output.scrollTop > 2);
    }
    const terminal = shell ? window.bindBashOutput(row) : null;
    if (!shell) output.onscroll = overflow;
    function open(value) {
      if (!value && step.contains(document.activeElement)) summary.focus({ preventScroll: true });
      summary.setAttribute('aria-expanded', value);
      step.inert = !value;
      if (shell) terminal.open(value);
      else if (value) overflow();
    }
    summary.onclick = () => {
      open(step.inert);
      if (shell && !step.inert) terminal.reveal();
    };
    function update(text) {
      if (shell) return terminal.update(text);
      const follow = output.scrollHeight - output.scrollTop - output.clientHeight < 3;
      outputCopy.hidden = !text;
      output.classList.toggle('is-empty', !text);
      const value = text || (row.dataset.state === 'running' ? '等待输出…' : '无输出');
      if (output.textContent === value) return;
      output.textContent = value;
      if (follow && !step.inert) output.scrollTop = output.scrollHeight;
      overflow();
    }
    function clock(at) {
      const value = ((at - event.at) / 1000).toFixed(1) + ' 秒';
      if (elapsed.textContent !== value) elapsed.textContent = value;
    }
    return {
      open, update, clock, append: terminal?.append, dispose: terminal?.dispose, stopReplay: terminal?.stopReplay,
      state(status, result, at, revealError) {
        const failed = status === 'error';
        if (status === 'running') {
          terminal?.start();
          exit.removeAttribute('aria-label');
          exit.replaceChildren();
          open(false);
        } else {
          const label = Number.isInteger(result.exitCode) ? (failed ? '失败，' : '') + '退出码 ' + result.exitCode : failed ? '失败' : '成功';
          exit.setAttribute('aria-label', (failed ? '失败' : '成功') + (Number.isInteger(result.exitCode) ? '，' + label : ''));
          exit.innerHTML = icon(failed ? 'failed' : 'check', 15) + label;
          if (failed && revealError) open(true);
        }
        clock(at);
        // 有的工具只在进度事件里给出输出，完成事件只返回退出码。
        if (shell) {
          if (status !== 'running') terminal.finish(result.text);
        } else if (status === 'running' || result.text !== undefined || outputCopy.hidden) update(result.text);
      },
    };
  }

  function create(parent, event, id, show) {
    const row = document.createElement('div');
    row.id = id;
    row.className = 'tool-row stream-fold';
    row.dataset.call = event.toolCallId;
    row.dataset.tool = event.toolName;
    const view = event.toolName === 'read' && parent.classList.contains('mixed-list') ? readRow(row, event.payload.file, show)
      : event.payload.file ? fileRow(row, event.payload.file, show) : commandRow(row, event);
    const verb = row.querySelector('.tool-verb');
    const labels = verbs[event.toolName];
    function state(name, payload, at, revealError) {
      row.dataset.state = name;
      row.setAttribute('aria-busy', String(name === 'running'));
      verb.textContent = labels[name === 'running' ? 0 : name === 'done' ? 1 : 2];
      view.state(name, payload, at, revealError);
    }
    function start() { state('running', {}, event.at); }
    function settle(end, revealError = true) {
      const result = end.payload || {};
      const failed = end.isError || (Number.isInteger(result.exitCode) && result.exitCode !== 0);
      state(failed ? 'error' : 'done', result, end.at, revealError);
    }
    start();
    parent.append(row);
    return { row, start, settle, ...view };
  }
  return { create };
})();
