/** 按正文切分评审样例。保留行节点，回看和局部开合互不改变。 */
window.streamMixed = (() => {
  const icon = window.reviewIcon;
  const md = window.streamMarkdown;
  const seconds = ms => `${Math.floor(ms / 1000)} 秒`;
  const category = { read: '读取了 # 个文件', write: '修改了 # 个文件', edit: '修改了 # 个文件',
    bash: '执行了 # 条命令', eval: '执行了 # 次代码' };

  function markup(turn) {
    return `<div class="stream-head">
      <button class="stream-duration" aria-expanded="false" title="查看执行记录" hidden>
        <time>用时 ${turn.seconds} 秒</time>${icon('chevron-right', 14)}
      </button>
      <button class="stream-replay">${icon('replay', 14)}重新播放</button>
    </div><div class="mixed-flow"></div>`;
  }

  function counts(items) {
    const sets = new Map();
    for (const { event, row } of items) {
      if (row.dataset.state !== 'done') continue;
      const file = event.payload.file;
      const key = file?.category || category[event.toolName];
      if (!sets.has(key)) sets.set(key, new Set());
      sets.get(key).add(file?.path || event.toolCallId);
    }
    return Array.from(sets, ([key, values]) => key.replace('#', values.size)).join('，');
  }

  function action(item) {
    if (!item) return '等待回复';
    const { file, summary, title } = item.event.payload;
    if (file) return item.row.querySelector('.tool-verb').textContent + ' ' + (file.short || window.toolSurface.fileInfo(file.path).name);
    const verb = { running: '', error: '执行失败：', done: '已完成：' }[item.row.dataset.state];
    return verb + (summary || title);
  }

  function group(flow, id) {
    const node = document.createElement('div');
    node.className = 'mixed-group';
    node.id = id;
    node.innerHTML = `<button class="mixed-title stream-toggle" aria-controls="${id}-list" aria-expanded="false">
      <span></span><strong hidden></strong><time></time>${icon('chevron-right', 15)}</button>
      <div class="mixed-list" id="${id}-list"></div><div class="mixed-thought" hidden>
      <button class="stream-toggle" aria-expanded="false">思考中 <time></time>${icon('chevron-right', 14)}</button>
      <div></div></div>`;
    flow.append(node);
    const head = node.querySelector('.mixed-title');
    const label = head.querySelector('span');
    const failure = head.querySelector('strong');
    const clock = head.querySelector('time');
    const list = node.querySelector('.mixed-list');
    const thought = node.querySelector('.mixed-thought');
    const toggle = thought.querySelector('button');
    const body = thought.querySelector('div');
    const items = [];
    let manual, thinking, closed = false, revealed = false;
    head.onclick = () => { manual = head.getAttribute('aria-expanded') !== 'true'; render(); };
    toggle.onclick = () => {
      body.hidden = !body.hidden;
      toggle.setAttribute('aria-expanded', String(!body.hidden));
    };
    function render() {
      const running = items.filter(item => item.row.dataset.state === 'running');
      const failed = items.filter(item => item.row.dataset.state === 'error');
      const single = closed && items.length === 1;
      const full = manual ?? (single || failed.length > 0);
      const title = closed ? counts(items) || '执行记录' : thinking ? thinking.heading || '思考中' : action(running.at(-1) || items.at(-1));
      label.textContent = title;
      head.title = title;
      head.disabled = !items.length;
      clock.hidden = closed;
      failure.hidden = !failed.length;
      failure.textContent = failed.length ? `${failed.length} 次失败` : '';
      head.setAttribute('aria-expanded', String(full));
      list.classList.toggle('is-full', full && !single);
      const recent = items.filter(item => item.end !== undefined).sort((a,b) => b.end - a.end).slice(0,2);
      for (const item of items) {
        item.row.hidden = !full && !running.includes(item) && (closed || !recent.includes(item));
      }
      if (full && failed.length && !revealed && !node.hidden) {
        revealed = true;
        list.scrollTop += failed[0].row.getBoundingClientRect().top - list.getBoundingClientRect().top - 34;
      }
      thought.hidden = !thinking?.text;
      if (thinking?.text) {
        toggle.hidden = Boolean(thinking.heading);
        body.textContent = thinking.text;
        body.hidden = !toggle.hidden && toggle.getAttribute('aria-expanded') !== 'true';
      }
    }
    function think(event) {
      thinking = event;
      toggle.setAttribute('aria-expanded', 'false');
      render();
    }
    return { node, list, items, render, think,
      close() { closed = true; if (!items.length) node.remove(); else think(null); },
      tick(elapsed) {
        const value = seconds(elapsed);
        if (clock.textContent !== value) clock.textContent = value;
        if (thinking && !thought.hidden && !toggle.hidden) {
          const time = toggle.querySelector('time');
          const duration = seconds(elapsed - thinking.at);
          if (time.textContent !== duration) time.textContent = duration;
        }
      },
    };
  }

  /** 只投递已到达的事件，模型子轮不参与结算。 */
  function bind(section, turn, restart, autoplay, showPreview) {
    const flow = section.querySelector('.mixed-flow');
    const receipt = section.querySelector('.stream-duration');
    const footer = section.querySelector('footer');
    const calls = new Map();
    const groups = [];
    let cursor = 0, current, active, messageIndex;
    function ensure() {
      if (!active) {
        active = group(flow, `segment-${section.dataset.turn}-${groups.length}`);
        groups.push(active);
      }
      return active;
    }
    function cut() {
      active?.close();
      active = null;
    }
    function history(show) {
      receipt.setAttribute('aria-expanded', String(show));
      receipt.title = show ? '收起执行记录' : '查看执行记录';
      for (const entry of groups) {
        entry.node.hidden = !show;
        if (show) entry.render();
        else entry.items.forEach(tool => tool.stopReplay?.());
      }
    }
    receipt.onclick = () => history(receipt.getAttribute('aria-expanded') !== 'true');
    function disposeCalls() {
      for (const tool of calls.values()) tool.dispose?.();
      calls.clear();
      groups.length = 0;
    }
    function appendText(delta) {
      if (!current) {
        if (!delta.trim()) return;
        cut();
        const article = document.createElement('article');
        article.className = 'stream-prose';
        const source = turn.messages[messageIndex];
        article.innerHTML = md.render(source);
        flow.append(article);
        current = { length: 0, total: source.length, reveal: md.prepare(article) };
        section.dataset.stage = 'answer';
      }
      current.length += delta.length;
      current.reveal(Math.min(1, current.length / current.total));
    }
    function receive(event) {
      switch (event.type) {
        case 'agent_start':
          disposeCalls();
          flow.replaceChildren();
          receipt.hidden = footer.hidden = true;
          messageIndex = -1;
          active = current = null;
          section.dataset.stage = 'waiting';
          ensure().render();
          break;
        case 'message_start':
          messageIndex++;
          current = null;
          break;
        case 'message_delta':
          if (event.deltaKind === 'thinking') {
            section.dataset.stage = 'thinking';
            ensure().think(event);
          } else if (event.deltaKind === 'text') appendText(event.delta);
          break;
        case 'message_end':
          if (!current && event.payload?.text) appendText(event.payload.text);
          current?.reveal(1);
          break;
        case 'tool_start': {
          const owner = ensure();
          const id = 'mixed-' + section.dataset.turn + '-' + calls.size;
          const tool = window.toolRows.create(owner.list, event, id, showPreview);
          Object.assign(tool, { event, owner });
          owner.items.push(tool);
          calls.set(event.toolCallId, tool);
          owner.think(null);
          section.dataset.stage = 'tool';
          break;
        }
        case 'tool_update': {
          const tool = calls.get(event.toolCallId);
          if (event.payload?.delta !== undefined) tool.append?.(event.payload.delta);
          else if (event.payload?.text !== undefined) tool.update?.(event.payload.text);
          break;
        }
        case 'tool_end': {
          const tool = calls.get(event.toolCallId);
          tool.end = event.at;
          tool.settle(event, false);
          tool.owner.render();
          break;
        }
        case 'agent_end':
          cut();
          history(false);
          receipt.setAttribute('aria-controls', groups.filter(g => g.items.length).map(g => g.node.id).join(' '));
          receipt.hidden = !calls.size;
          footer.hidden = false;
          section.dataset.stage = 'done';
          break;
      }
    }
    function paint(elapsed) {
      while (cursor < turn.events.length && turn.events[cursor].at <= elapsed) receive(turn.events[cursor++]);
      for (const tool of calls.values()) if (tool.end === undefined) tool.clock?.(elapsed);
      active?.tick(elapsed);
    }
    const stop = window.bindStreamReplay(section, turn.seconds * 1000, () => { cursor = 0; restart(); }, paint, autoplay);
    return () => { stop(); disposeCalls(); };
  }
  return { markup, bind };
})();
