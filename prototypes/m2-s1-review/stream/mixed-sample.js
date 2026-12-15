/** 一次用户请求，三次模型调用。正文之后仍可继续调用工具。 */
window.makeMixedSample = session => {
  const files = window.reviewSnapshots;
  const timeline = window.reviewTimeline(
    '会话搜索每次都要重读所有文件吗？帮我看一下实现，跑一下现有测试，再解释文件修改或删除后会发生什么。',
    [
      session.body,
      '`readCachedPlainText` 会比对**修改时间和文件大小**。我再跑一下检索测试，看看它覆盖了哪些情况。',
      [
        '现有检索测试通过了，但没有单独验证缓存失效。按当前实现，三种情况会这样处理。',
        '',
        '| 场景 | 下一次搜索 |',
        '| --- | --- |',
        '| 文件未变 | 直接复用缓存，不再解析正文 |',
        '| 文件被修改 | 时间或大小变化时，重新读取并更新缓存 |',
        '| 文件被删除 | 不再出现在目录中，跳过该文件 |',
        '',
        '还有一个边界情况。如果文件内容变了，大小和修改时间却都没变，仍可能读到旧正文。',
      ].join('\n'),
    ],
    { input: '3,182', output: '526', cost: '0.016' },
  );
  timeline.message(0, 0, 900, 2490);
  timeline.tool('read-source', 'read', 2490, 4040, { file: files.source });
  timeline.tool('read-tests', 'read', 2640, 3570, { file: files.tests });
  timeline.endTurn(4100);
  timeline.message(1, 4400, 5300, 7660);
  timeline.tool('test-search', 'bash', 7660, 9290, {
    command: 'bun test packages/host-core/src/__tests__/cold-read.test.ts',
    summary: '会话检索测试',
    cwd: 'D:\\AI-STUDY\\omp-bot',
  }, { text: '1 项通过，0 项失败', exitCode: 0 });
  timeline.endTurn(9390);
  timeline.message(2, 10400, 10400, 14800);
  timeline.endTurn(14850);
  return timeline.finish(15200);
};
