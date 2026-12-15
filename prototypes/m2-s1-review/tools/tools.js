/** 工具卡片评审与普通会话使用同一条对话流。入口首次展示已展开的完整执行记录。 */
window.makeToolSample = () => {
  const files = window.reviewSnapshots;
  const timeline = window.reviewTimeline(
    '把盘符根目录设为工作区时打不开，帮我修一下，再补上回归测试。',
    [
      '我先核对工作区的路径规则，再用两个 Windows 路径复现问题。',
      '旧逻辑把 `D:\\` 截成了 `D:`。我会先保留根路径，再处理末尾的分隔符。',
      '已修复根目录无法打开的问题。**4 项回归测试全部通过**，覆盖盘符根目录、共享目录和两种普通目录。',
    ],
    { input: '2,436', output: '728', cost: '0.012', reviewTools: true },
  );
  timeline.message(0, 0, 450, 1720);
  timeline.tool('rules', 'read', 1720, 3060, { file: files.workspace });
  timeline.tool('source', 'read', 1980, 3270, { file: files.original });
  timeline.tool('config', 'read', 2240, 2940, { file: files.manifest });
  timeline.endTurn(3390);
  timeline.tool('compare', 'eval', 3730, 5460, {
    title: '对比两种路径的解析结果',
    language: 'javascript',
    code: String.raw`const { normalizePath } = await import("./src/workspace/path.ts");
for (const path of ["D:\\", "D:\\demo\\"]) {
  console.log(path, "→", normalizePath(path));
}`,
  }, { text: 'D:\\       → D:\nD:\\demo\\  → D:\\demo', exitCode: 0 });
  timeline.tool('add-tests', 'write', 5670, 7180, { file: files.write });
  const test = { command: 'bun test tests/workspace-path.test.ts', cwd: 'D:\\AI-STUDY\\omp-bot' };
  // 模拟真实输出分块，进度与下一条结果共用一行。首条颜色序列刻意拆在两个数据块中。
  const ansi = (code, text) => `\x1b[${code}m${text}\x1b[0m`;
  const reset = '\r\x1b[2K';
  const cases = [
    ['保留盘符根目录', 'D:\\', 'D:'],
    ['去除普通目录的末尾分隔符'],
    ['保留共享目录的根路径', '\\\\server\\share\\', '\\\\server\\share'],
    ['不修改已规范化的路径'],
  ];
  function testOutput(fixed) {
    const chunks = [ansi(1, 'bun test') + ' ' + ansi(90, 'v1.3.5') + '\n\n\x1b[', '36mtests/workspace-path.test.ts\x1b[0m\n'];
    cases.forEach(([label, expected, actual], index) => {
      const failed = !fixed && expected;
      chunks.push(ansi(35, '⠹') + ' ' + ansi(90, `正在测试  ${index + 1}/4  ${label}`));
      const mark = failed ? ansi(91, '✗') : ansi(32, '✓');
      const time = ansi(90, '[' + ['0.42', '0.18', '0.26', '0.06'][index] + ' ms]');
      chunks.push(reset + mark + ' ' + label + '  ' + time + '\n');
      if (failed) {
        chunks.push('  ' + ansi(90, '预期') + '  ' + ansi(32, expected) + '\n'
          + '  ' + ansi(90, '实际') + '  ' + ansi(31, actual) + '\n');
      }
    });
    chunks.push('\n' + ansi('1;32', fixed ? '4 项通过' : '2 项通过') + '，'
      + (fixed ? ansi(90, '0 项失败') : ansi('1;31', '2 项失败')));
    return chunks;
  }
  timeline.tool('reproduce', 'bash', 7340, 9760, { ...test, summary: '工作区路径测试' }, {
    exitCode: 1, isError: true, chunks: testOutput(false),
  });
  timeline.endTurn(9860);
  timeline.message(1, 10480, 11050, 12830);
  timeline.tool('fix', 'edit', 12830, 14430, { file: files.edit });
  timeline.tool('verify', 'bash', 14700, 17480, { ...test, summary: '修复后的路径回归测试' }, {
    exitCode: 0, chunks: testOutput(true),
  });
  timeline.endTurn(17560);
  timeline.message(2, 18000, 18000, 20200);
  timeline.endTurn(20240);
  return timeline.finish(20500);
};
