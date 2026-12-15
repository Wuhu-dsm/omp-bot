/** 混合轮次按事件追加正文和工具。同一请求只有一个完成入口和一组回复操作。 */
window.streamMixed = (() => {
  const icon = window.reviewIcon;
  const md = window.streamMarkdown;

  function markup(turn) {
    return `<div class="stream-head">
      <button class="stream-duration" aria-expanded="false" title="查看执行记录" hidden>
        <time>用时 ${turn.seconds} 秒</time>${icon('chevron-right', 14)}
      </button>
      <button class="stream-replay">${icon('replay', 14)}重新播放</button>
    </div>
    <div class="mixed-flow"></div>
    <div class="stream-thinking mixed-thinking" role="status" hidden><span>思考中</span><time></time></div>
    <div class="mixed-wait" role="status" aria-label="等待下一段回复" hidden><i></i><i></i><i></i></div>`;
  }

  /** 时钟只投递到期事件，单条消息和模型子轮结束均不能触发整轮结算。 */
  function bind(section, turn, restart, autoplay, showPreview) {
    const flow = section.querySelector('.mixed-flow');
    const receipt = section.querySelector('.stream-duration');
    const replay = section.querySelector('.stream-replay');
    const footer = section.querySelector('footer');
    const thinking = section.querySelector('.mixed-thinking');
    const clock = thinking.querySelector('time');
    const waiting = section.querySelector('.mixed-wait');
    const calls = new Map();
    let cursor = 0;
    let initialHistory = Boolean(turn.reviewTools);
    let messageIndex;
    let current;
    let segmentStart;
    let waitingSince;

    function status(stage, at) {
      section.dataset.stage = stage;
      thinking.hidden = stage !== 'thinking';
      waiting.hidden = true;
      if (stage === 'thinking') segmentStart = at;
      waitingSince = stage === 'waiting' ? at : null;
    }
    function fold(tool, closed) {
      if (closed) tool.stopReplay?.();
      if (closed && tool.row.contains(document.activeElement)) replay.focus({ preventScroll: true });
      tool.row.inert = closed;
    }
    function history(show) {
      receipt.setAttribute('aria-expanded', String(show));
      receipt.title = show ? '收起执行记录' : '查看执行记录';
      for (const tool of calls.values()) fold(tool, !show);
    }
    receipt.onclick = () => history(receipt.getAttribute('aria-expanded') !== 'true');

    function disposeCalls() {
      for (const tool of calls.values()) tool.dispose?.();
      calls.clear();
    }
    function begin() {
      disposeCalls();
      flow.replaceChildren();
      receipt.hidden = footer.hidden = true;
      messageIndex = -1;
      current = null;
      history(false);
      status('waiting', 0);
    }

    function appendText(delta) {
      if (!current) {
        // 后续正文到达时只折叠已结束的工具，保留所有在先的正文节点和选区。
        for (const tool of calls.values()) {
          if (tool.row.dataset.state !== 'running') fold(tool, true);
        }
        const article = document.createElement('article');
        article.className = 'stream-prose';
        const source = turn.messages[messageIndex];
        article.innerHTML = md.render(source);
        flow.append(article);
        current = { length: 0, total: source.length, reveal: md.prepare(article) };
        status('answer');
      }
      current.length += delta.length;
      current.reveal(Math.min(1, current.length / current.total));
    }

    function receive(event) {
      switch (event.type) {
        case 'agent_start':
          begin();
          break;
        case 'message_start':
          if (event.role !== 'assistant') break;
          messageIndex++;
          current = null;
          break;
        case 'message_delta':
          if (event.role !== 'assistant') break;
          if (event.deltaKind === 'thinking') {
            if (thinking.hidden) status('thinking', event.at);
          } else if (event.deltaKind === 'text' && event.delta) appendText(event.delta);
          break;
        case 'message_end':
          if (event.role !== 'assistant') break;
          // 完整快照只用于补齐无增量的消息，不能再追加一次已显示的正文。
          if (!current && event.payload?.text) appendText(event.payload.text);
          current?.reveal(1);
          status('waiting', event.at);
          break;
        case 'tool_start': {
          const id = 'mixed-' + section.dataset.turn + '-' + calls.size;
          const tool = window.toolRows.create(flow, event, id, showPreview);
          calls.set(event.toolCallId, tool);
          if (turn.reviewTools && !initialHistory && event.toolName === 'bash') tool.open(true);
          status('tool');
          break;
        }
        case 'tool_update': {
          const tool = calls.get(event.toolCallId);
          if (event.payload?.delta !== undefined) tool.append?.(event.payload.delta);
          else if (event.payload?.text !== undefined) tool.update?.(event.payload.text);
          break;
        }
        case 'tool_end':
          // 初次还原历史时不触发失败自动展开，避免折叠前闪现终端。
          calls.get(event.toolCallId).settle(event, !initialHistory);
          if (![...calls.values()].some(tool => tool.row.dataset.state === 'running')) {
            status('waiting', event.at);
          }
          break;
        case 'agent_end':
          for (const tool of calls.values()) tool.open?.(false);
          history(initialHistory);
          receipt.setAttribute('aria-controls', [...calls.values()].map(tool => tool.row.id).join(' '));
          receipt.hidden = footer.hidden = false;
          status('done');
          break;
        // turn_end 只结束一次模型调用。无文本的工具进度只维持运行态。
      }
    }

    function paint(elapsed) {
      while (cursor < turn.events.length && turn.events[cursor].at <= elapsed) receive(turn.events[cursor++]);
      for (const tool of calls.values()) {
        if (tool.row.dataset.state === 'running') tool.clock?.(elapsed);
      }
      if (!thinking.hidden) {
        const value = `${((elapsed - segmentStart) / 1000).toFixed(1)} 秒`;
        if (clock.textContent !== value) clock.textContent = value;
      }
      waiting.hidden = waitingSince === null || elapsed - waitingSince < 500;
    }
    const stop = window.bindStreamReplay(section, turn.seconds * 1000, () => {
      cursor = 0;
      initialHistory = false;
      restart();
    }, paint, autoplay);
    return () => { stop(); disposeCalls(); };
  }

  return { markup, bind };
})();
