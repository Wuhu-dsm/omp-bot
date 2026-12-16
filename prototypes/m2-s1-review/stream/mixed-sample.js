/** 同轮展示逆序完成、两类公开思考、正文断组以及失败重试。 */
window.makeMixedSample = session => {
  const files = window.reviewSnapshots;
  const timeline = window.reviewTimeline(session.body, [
    '根目录的末尾分隔符被删掉了。我会保留根路径，再运行测试。',
    '已修复根目录识别。第一次测试的路径有误，改用项目内的测试路径后，**4 项测试全部通过**。',
  ], { input: '3,182', output: '526', cost: '0.016' });
  const cwd = 'D:\\AI-STUDY\\omp-bot';
  timeline.tool('docs', 'read', 450, 1100, { file: files.docs });
  timeline.tool('config', 'read', 1200, 1900, { file: files.manifest });
  timeline.tool('outline', 'read', 2000, 2700, { file: files.outline });
  timeline.tool('dependencies', 'bash', 2800, 6450, { command: 'bun pm ls', summary: '检查项目依赖', cwd }, { exitCode: 0, text: 'typescript@5.9.0' });
  timeline.tool('read-source', 'read', 3150, 5800, { file: files.segments });
  timeline.endTurn(6500);
  timeline.think(6600);
  timeline.think(8700, '盘符根目录与普通目录需要分别处理。', '核对工作区的路径规则');
  timeline.think(11600, '先保留根路径，再检查普通目录是否仍能去掉末尾的分隔符。');
  timeline.message(0, 16500, 16500, 18000);
  timeline.tool('fix', 'edit', 18200, 19800, { file: files.edit });
  timeline.tool('test', 'bash', 20000, 21600, { cwd, command: 'bun test test/path.test.ts', summary: '检查工作区路径' }, { text: '未找到对应的测试文件', exitCode: 1 });
  timeline.tool('retry', 'bash', 22000, 24400, { cwd, command: 'bun test tests/workspace-path.test.ts', summary: '重新检查工作区路径' }, { text: '4 项通过，0 项失败', exitCode: 0 });
  timeline.endTurn(24500);
  timeline.message(1, 25000, 25000, 27300);
  timeline.endTurn(27400);
  return timeline.finish(28000);
};
