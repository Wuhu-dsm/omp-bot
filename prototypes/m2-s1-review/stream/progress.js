/** 对话回放以任务事件、最终回答首字和整轮结束为边界。回放控件独立于执行状态。 */
window.bindStreamProgress = (section, turn, startReplay, showPreview) => {
  const find = selector => section.querySelector(selector);
  const toggle = find('.stream-toggle');
  const clock = toggle.querySelector('time');
  const receipt = find('.stream-duration');
  const plan = find('.stream-plan');
  const log = find('.stream-log');
  const replay = find('.stream-replay');
  const tasks = section.querySelectorAll('.stream-plan li');
  const list = log.firstElementChild;
  const read = window.toolRows.create(list, {
    toolCallId: 'cache-source', toolName: 'read', at: 0,
    payload: { file: window.reviewSnapshots.source },
  }, log.id + '-read', showPreview);
  read.settle({ at: 650 });
  const checked = document.createElement('div');
  checked.className = 'stream-event';
  checked.innerHTML = '已检查 <code>readCachedPlainText</code>';
  list.append(checked);
  const command = window.toolRows.create(list, {
    toolCallId: 'cache-test', toolName: 'bash', at: turn.tasks.find(t => t.command === 'running').at,
    payload: {
      cwd: 'D:\\AI-STUDY\\omp-bot', summary: '缓存测试',
      command: 'bun test packages/host-core/src/__tests__ -t "缓存"',
    },
  }, log.id + '-cmd', showPreview);
  const thinking = find('.stream-thinking');
  const footer = find('.stream-footer');
  const article = find('article');
  const reveal = window.streamMarkdown.prepare(article);
  const duration = turn.seconds * 1000;
  const { replyAt } = turn;
  let stage;
  let task;

  function expandWork(value) {
    toggle.setAttribute('aria-expanded', value);
    plan.inert = log.inert = !value;
  }
  function showHistory(value) {
    receipt.setAttribute('aria-expanded', value);
    receipt.title = value ? '收起执行记录' : '查看执行记录';
    log.inert = !value;
  }
  toggle.onclick = () => expandWork(plan.inert);
  receipt.onclick = () => showHistory(log.inert);

  /** 回看仅复用已完成的公开事件，不恢复运行时标题、清单和思考提示。 */
  function activity(event) {
    read.row.hidden = !event.read;
    checked.hidden = !event.checked;
    command.row.hidden = !event.command;
    if (event.command === 'running') {
      command.start();
      command.open(true);
    } else if (event.command === 'done') {
      command.settle({ at: event.at, payload: { text: '2 项通过，0 项失败', exitCode: 0 } });
      command.open(false);
    }
  }
  function work(elapsed) {
    const active = turn.tasks.findLast(event => elapsed >= event.at);
    if (task !== active) {
      task = active;
      tasks.forEach((item, index) => {
        const event = turn.tasks[index];
        item.dataset.state = event === task ? 'running' : event.at < task.at ? 'done' : 'waiting';
        if (event === task) item.setAttribute('aria-current', 'step');
        else item.removeAttribute('aria-current');
      });
      toggle.querySelector('span').textContent = `正在${task.name}`;
      thinking.hidden = !task.thinking;
      activity(task);
    }
    if (task.command === 'running') command.clock(elapsed);
    const time = `${(elapsed / 1000).toFixed(1)} 秒`;
    if (clock.textContent !== time) clock.textContent = time;
    if (task.thinking) {
      const segment = thinking.querySelector('time');
      const text = `${Math.floor((elapsed - task.at) / 1000)} 秒`;
      if (segment.textContent !== text) segment.textContent = text;
    }
  }

  function enter(next) {
    stage = section.dataset.stage = next;
    const working = stage === 'work';
    const settling = stage === 'settling';
    const done = stage === 'done';
    const answering = stage === 'answer';
    // 仅在即将隐藏的控件持有焦点时归还焦点。读者正在操作代码块时不抢焦点。
    if (!working && (toggle === document.activeElement || log.contains(document.activeElement))) {
      replay.focus({ preventScroll: true });
    }
    toggle.hidden = plan.hidden = answering || done;
    toggle.inert = settling;
    receipt.hidden = footer.hidden = !done;
    log.hidden = answering;
    thinking.hidden = true;
    article.hidden = working || settling;
    showHistory(false);
    expandWork(working);
    if (working) {
      task = null;
      reveal(0);
    } else if (settling) {
      tasks.forEach(item => {
        item.dataset.state = 'done';
        item.removeAttribute('aria-current');
      });
    } else {
      toggle.querySelector('span').textContent = '';
      clock.textContent = '';
      command.open(false);
      if (done) activity(turn.tasks.at(-1));
    }
  }

  function paint(elapsed) {
    // 样例在首字前留出收起动画。即便后台切回跳过动画，正文也与活动区互斥。
    const next = elapsed >= duration ? 'done' : elapsed >= replyAt ? 'answer'
      : elapsed >= replyAt - 250 ? 'settling' : 'work';
    if (stage !== next) enter(next);
    if (stage === 'work') work(elapsed);
    if (stage === 'answer' || stage === 'done') reveal((elapsed - replyAt) / (duration - replyAt));
  }

  const stop = window.bindStreamReplay(section, duration, startReplay, paint);
  return () => { stop(); command.dispose(); };
};
