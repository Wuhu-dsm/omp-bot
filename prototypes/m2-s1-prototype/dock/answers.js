/** 按请求保存题目草稿。翻页只更新页码，整组提交才构造回执。 */
window.ompAnswers = (() => {
  function init(request) {
    const approval = request.method === "confirm" || request.scopes;
    if (approval) {
      const labels = request.options || ["仅允许这一次", "拒绝"];
      request.scopes ??= ["once", "deny"];
      request.questions = [{ title: request.title, options: labels }];
    }
    if (!request.questions) return;
    request.page = 0;
    request.answers = request.questions.map(() => ({
      selected: approval ? [0] : [], other: false, text: "", skipped: false,
    }));
  }

  function fields(request) {
    const i = request.page;
    const question = request.questions[i];
    const answer = request.answers[i];
    const custom = request.alternative ? request.scopes.indexOf("deny") : question.options.length;
    return { question, answer, custom };
  }

  function choose(request, index, toggleCustom = false) {
    const { question, answer, custom } = fields(request);
    answer.skipped = false;
    if (question.other && index === custom) {
      if (!question.multiple) answer.selected = [];
      answer.other = !(question.multiple && toggleCustom && answer.other);
      return;
    }
    if (index < 0 || index >= question.options.length) return;
    if (question.multiple) {
      if (!answer.text.trim()) answer.other = false;
      const values = new Set(answer.selected);
      if (values.has(index)) values.delete(index);
      else values.add(index);
      answer.selected = [...values].sort((a, b) => a - b);
    } else {
      answer.selected = [index];
      answer.other = Boolean(request.alternative && index === custom);
    }
  }

  function valid(request) {
    const { answer } = fields(request);
    return !!answer.selected.length || (answer.other && !!answer.text.trim());
  }

  function skip(request) {
    const { answer } = fields(request);
    Object.assign(answer, { selected: [], other: false, text: "", skipped: true });
  }

  /** 未作答、跳过和自由输入分开保存。退出时不把未发出的草稿记成已答。 */
  function rows(request, cancelled = false) {
    return request.questions.map((q, i) => {
      const answer = request.answers[i];
      const values = cancelled ? [] : answer.selected.map(index => q.options[index]);
      if (!cancelled && answer.other && answer.text.trim()) values.push(answer.text.trim());
      return { title: q.title, values, skipped: answer.skipped };
    });
  }

  function response(request) {
    if (!request.scopes) return { cancelled: false, value: { answers: rows(request) } };
    const { answer, question } = fields(request);
    const index = answer.selected[0];
    const decision = request.scopes[index];
    const value = request.method === "confirm" ? decision === "once" : question.options[index];
    return { cancelled: false, value, decision, alternative: decision === "deny" ? answer.text.trim() : "" };
  }

  /** 只将已经处理的审批写入记录。命令结果必须来自另外提供的演示结果。 */
  function decision(request, response, hasNext) {
    const scope = response.cancelled ? "skip" : request.method === "confirm"
      ? (response.value === true ? "once" : "deny") : response.decision;
    const allowed = ["once", "session", "always"].includes(scope);
    return {
      kind: "decision", scope, summary: request.summary || request.title, command: request.command,
      cwd: request.cwd, alternative: response.alternative, opened: allowed && hasNext,
      result: allowed ? request.sampleResult : undefined,
    };
  }

  return { init, fields, choose, valid, skip, rows, response, decision };
})();
