/** 对话流样例与单轮结构，不包含模型推理原文。分支复用已完成轮次的快照。 */
(() => {
  const { reviewIcon: icon } = window;
  function samples(session) {
    if (session.turns) return session.turns;
    if (session.id === 'tools') return [window.makeToolSample()];
    if (session.id === 'mixed') return [window.makeMixedSample(session)];
    if (session.id !== 'stream') return [{
      question: session.title, answer: session.body,
    }];
    return [
      {
        question: '历史会话多了以后，怎么判断搜索慢在哪一步？',
        seconds: 4.6, input: '1,302', output: '186', cost: '0.006',
        answer: [
          '先把**读取目录**和**检索正文**分开计时，再用相同的关键词连续搜索两次。',
          '1. 首次搜索记录文件数量、读取字节数和解析耗时。\n2. 再次搜索时，确认未修改的文件是否命中了缓存。',
          session.body,
          '可以把两次运行的日志保存成 `search.jsonl`，用下面的脚本对比耗时。',
          '```python compare.py\nimport json\nfrom pathlib import Path\n\nfor row in Path("search.jsonl").read_text().splitlines():\n    run = json.loads(row)\n    print(run["phase"], run["duration_ms"])\n```',
          '```bash\npython compare.py\n```',
        ].join('\n\n'),
      },
      {
        question: '能复用上一次提取的会话正文吗？给我看一下 TypeScript 里的缓存命中逻辑，再说明文件被修改或删除后，怎么避免搜到旧内容。',
        seconds: 11.8, input: '2,416', output: '394', cost: '0.012',
        replyAt: 5150,
        tasks: [
          { at: 0, name: '定位会话搜索入口' },
          { at: 650, name: '核对缓存命中条件', thinking: true, read: true },
          { at: 3150, name: '验证修改和删除场景', read: true, checked: true, command: 'running' },
          { at: 4450, name: '整理示例与结论', read: true, checked: true, command: 'done' },
        ],
        answer: [
          '可以。**缓存每个文件的正文**，每次搜索仍然读取最新的文件列表。这样换一个关键词，也能复用上次的解析结果。',
          '下面是 `readCachedPlainText` 的关键逻辑。',
          '```ts cold-read.ts\nconst cached = this.textCache.get(filePath);\nif (cached && cached.mtimeMs === mtimeMs && cached.size === size) {\n  return cached.plainText;\n}\n\nconst entries = await this.readTranscript(filePath);\nconst plainText = entries.map(entry => entry.text).join("\\n");\nthis.textCache.set(filePath, { mtimeMs, size, plainText });\nreturn plainText;\n```',
          '- **文件修改后**，修改时间或大小发生变化，就重新读取并更新缓存。\n- **文件删除后**，它不再出现在本次列表里，搜索时自然会跳过。可以一并清理对应的缓存。',
          '如果文件大小和修改时间都可能保持不变，还需要结合文件变更通知或内容摘要来判断。',
        ].join('\n\n'),
      },
    ];
  }

  function activity(turn, index, escape) {
    const id = `stream-log-${index}`;
    return `<div class="stream-fold stream-plan" id="${id}-tasks" inert><div><ol aria-label="任务进度">
      ${turn.tasks.map(task => `<li><i aria-hidden="true">${icon('check', 13)}</i>${escape(task.name)}</li>`).join('')}
    </ol></div></div>
    <div class="stream-head">
      <button class="stream-toggle" aria-controls="${id} ${id}-tasks" aria-expanded="false" hidden>
        <span></span><time></time>${icon('chevron-down', 15)}
      </button>
      <button class="stream-duration" aria-controls="${id}" aria-expanded="false" title="查看执行记录">
        <time>用时 ${turn.seconds} 秒</time>${icon('chevron-right', 14)}
      </button>
      <button class="stream-replay">${icon('replay', 14)}重新播放</button>
    </div>
    <div class="stream-fold stream-log" id="${id}" inert><div></div></div>
    <div class="stream-thinking" role="status" hidden><span>思考中</span><time></time></div>`;
  }

  function footer(turn) {
    const button = (id, title, glyph, vote = false) =>
      `<button type="button" data-action="${id}" aria-label="${title}" data-hint="${title}"
        ${vote ? 'aria-pressed="false"' : ''}>${icon(glyph, 16)}</button>`;
    return `<footer class="stream-footer">
      <div class="stream-actions" role="group" aria-label="回复操作">
        ${button('copy', '复制回复', 'copy')}
        ${button('like', '点赞', 'like', true)}
        ${button('dislike', '点踩', 'dislike', true)}
        ${button('fork', '从此处分支', 'branch')}
      </div>
      ${turn.input ? `<div class="stream-metrics"><span>输入 ${turn.input} 词元</span>
        <span>输出 ${turn.output} 词元</span><span>预估 $${turn.cost}</span></div>` : ''}
    </footer>`;
  }
  /** 所有回复共用同一组操作，只有具有过程事件的轮次提供回放。 */
  function render(turn, index, escape) {
    const header = turn.tasks ? activity(turn, index, escape) : turn.seconds
      ? `<div class="stream-head"><time>用时 ${turn.seconds} 秒</time></div>` : '';
    const body = turn.events ? window.streamMixed.markup(turn)
      : header + `<article class="stream-prose">${window.streamMarkdown.render(turn.answer)}</article>`;
    return `<section class="stream-turn" data-turn="${index}" data-stage="done">
      <div class="stream-user">${escape(turn.question)}</div>
      ${body}
      ${footer(turn)}
    </section>`;
  }
  window.streamTurns = { samples, render };
})();
