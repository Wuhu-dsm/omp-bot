/** 生成本地评审时序。工具内容、输出与时钟分离，不执行快照中的任何命令。 */
window.reviewTimeline = (question, messages, usage) => {
  const events = [{ at: 0, type: 'agent_start' }];
  const event = (at, type, data) => events.push({ at, type, ...data });
  function message(index, start, firstText, end) {
    const role = 'assistant';
    const text = messages[index];
    event(start, 'turn_start');
    event(start, 'message_start', { role });
    if (firstText > start) event(start, 'message_delta', { role, deltaKind: 'thinking' });
    const chunks = Math.ceil((end - firstText) / 48);
    let offset = 0;
    for (let i = 1; i <= chunks; i++) {
      const limit = Math.ceil(text.length * i / chunks);
      if (limit > offset) {
        event(firstText + (i - 1) * 48, 'message_delta', { role, deltaKind: 'text', delta: text.slice(offset, limit) });
      }
      offset = limit;
    }
    event(end, 'message_end', { role, payload: { text } });
  }
  /** 逆序结束时依然由调用编号识别。只有样例中带内容的进度事件才展示增量。 */
  function tool(toolCallId, toolName, start, end, payload, result = {}) {
    const fields = { toolCallId, toolName };
    event(start, 'tool_start', { ...fields, payload });
    const { chunks, ...final } = result;
    chunks?.forEach((delta, index) => {
      const at = start + (end - start) * (0.06 + 0.86 * index / chunks.length);
      event(at, 'tool_update', { ...fields, payload: { delta } });
    });
    const lines = chunks ? [] : result.text?.split('\n') ?? [];
    for (let i = 1; i < lines.length; i++) {
      const at = start + (end - start) * (0.12 + 0.82 * i / lines.length);
      event(at, 'tool_update', { ...fields, payload: { text: lines.slice(0, i).join('\n') } });
    }
    event(end, 'tool_end', { ...fields, isError: final.isError, payload: final });
  }
  function endTurn(at) {
    event(at, 'turn_end');
  }
  function finish(at) {
    event(at, 'agent_end');
    events.sort((a, b) => a.at - b.at);
    return { question, answer: messages.join('\n\n'), messages, events, seconds: at / 1000, ...usage };
  }
  function think(at, text, heading) {
    event(at, 'message_delta', { role: 'assistant', deltaKind: 'thinking', text, heading });
  }
  return { message, tool, think, endTurn, finish };
};
