/** 锁定当次返回对应的用户文案及旧记录不能补推的边界。 */
import { expect, test } from 'bun:test';
import type { ReadFacts, ReadSource } from '@omp-bot/protocol';
import type { Tool } from '../model';
import { readLabel } from './read-label';

function reading(read?: ReadFacts, record?: Partial<Tool>): Tool {
  return { id: 'read', name: 'read', args: {}, started: 0, status: 'success', output: '', read, ...record };
}

test.each([
  [{ source: 'directory', result: 'directory', target: 'D:\\项目\\docs' }, '浏览了目录', 'docs/', ''],
  [{ source: 'directory', result: 'directory', target: 'D:\\' }, '浏览了目录', 'D:/', ''],
  [{ source: 'file', result: 'full', target: 'D:\\项目\\package.json', lines: 43 }, '读取了', 'package.json', '全文（43 行）'],
  [{ source: 'file', result: 'lines', target: 'src/a.ts', ranges: [{ start: 7, end: 7 }] }, '读取了', 'a.ts', '的第 7 行'],
  [{ source: 'file', result: 'lines', target: 'src/a.ts', ranges: [{ start: 2, end: 4 }, { start: 18, end: 20 }] }, '读取了', 'a.ts', '的第 2–4、18–20 行'],
  [{ source: 'file', result: 'empty', target: 'logs/a.txt' }, '', 'a.txt', '是空文件'],
  [{ source: 'file', result: 'partial', target: '记录.log' }, '读取了', '记录.log', '的部分内容'],
  [{ source: 'file', result: 'text', target: 'status:7', selector: '2-4,18-20:raw' }, '查看了', 'status:7', '的内容'],
  [{ source: 'file', result: 'structure', target: '文档.md' }, '浏览了', '文档.md', '的结构'],
  [{ source: 'file', result: 'code', target: 'src/a.ts' }, '浏览了', 'a.ts', '的代码结构'],
  [{ source: 'file', result: 'conflicts', target: 'a.ts', conflicts: 2 }, '检查了', 'a.ts', '的合并冲突，发现 2 处'],
  [{ source: 'file', result: 'conflicts', target: 'a.ts', conflicts: 0 }, '检查了', 'a.ts', '的合并冲突，未发现冲突'],
  [{ source: 'batch', result: 'batch', targets: ['a.txt', 'skill://guide', 'docs/'] }, '批量读取', '', '，共 3 个目标'],
  [{ source: 'web', result: 'page', target: 'https://example.org:8443/docs/page' }, '查看了', 'example.org:8443/page', '的网页'],
  [{ source: 'web', result: 'html', target: 'https://example.org' }, '查看了', 'example.org', '的网页源码'],
  [{ source: 'web', result: 'resource', target: 'www.example.org/data/log' }, '查看了', 'www.example.org/log', '的资源内容'],
  [{ source: 'resource', result: 'resource', target: 'custom://project/run/log' }, '查看了', 'custom://project/log', '的资源内容'],
  [{ source: 'file', result: 'filter', target: 'data.json' }, '筛选了', 'data.json', '中的数据'],
  [{ source: 'database', result: 'tables', target: 'app.db' }, '浏览了', 'app.db', '的表清单'],
  [{ source: 'database', result: 'query', target: 'app.db', table: 'users' }, '查询了', 'app.db', '中的 users 表'],
  [{ source: 'archive', result: 'archive', target: 'src.zip' }, '浏览了', 'src.zip', '的目录'],
  [{ source: 'archive', result: 'archive', target: 'src.zip', member: 'root/images' }, '浏览了', 'src.zip', '中的目录 images/'],
  [{ source: 'archive', result: 'member', target: 'src.zip', member: 'src/main.ts' }, '查看了', 'src.zip', '中的 main.ts'],
  [{ source: 'file', result: 'document', target: '报告.pdf' }, '查看了', '报告.pdf', '的提取结果'],
  [{ source: 'file', result: 'cells', target: 'demo.ipynb' }, '查看了', 'demo.ipynb', '的单元格'],
  [{ source: 'file', result: 'json', target: 'demo.ipynb' }, '查看了', 'demo.ipynb', '的原始 JSON'],
  [{ source: 'file', result: 'analysis', target: 'app.cpuprofile' }, '查看了', 'app.cpuprofile', '的分析结果'],
  [{ source: 'file', result: 'image', target: '月面.svg' }, '查看了', '月面.svg', ''],
  [{ source: 'file', result: 'imageInfo', target: '月面.webp' }, '查看了', '月面.webp', '的图片信息'],
  [{ source: 'file', result: 'answer', target: '月面.webp' }, '获取了', '月面.webp', '的问答结果'],
  [{ source: 'file', result: 'screenshot', target: '报告.pdf', page: 2 }, '查看了', '报告.pdf', '的第 2 页截图'],
  [{ source: 'file', result: 'audio', target: '片段.wav' }, '查看了', '片段.wav', '的音频信息'],
  [{ source: 'file', result: 'video', target: '片段.mp4' }, '查看了', '片段.mp4', '的视频信息'],
  [{ source: 'file', result: 'frame', target: '片段.mp4', frame: 0 }, '查看了', '片段.mp4', '的第 0 帧'],
  [{ source: 'file', result: 'frame', target: '片段.mp4', timestamp: '0:05' }, '查看了', '片段.mp4', '在 0:05 处的画面'],
  [{ source: 'file', result: 'metadata', target: 'app.exe' }, '查看了', 'app.exe', '的文件信息'],
  [{ source: 'file', result: 'notice', target: 'app.exe' }, '读取', 'app.exe', '时返回了提示'],
  [{ source: 'file', result: 'none', target: 'app.exe' }, '读取', 'app.exe', '时没有返回内容'],
  [{ source: 'file', result: 'unknown', target: 'app.exe' }, '查看了', 'app.exe', '的读取结果'],
] satisfies [ReadFacts, string, string, string][])('为返回事实 %p 选择行文', (facts, before, name, after) => {
  expect(readLabel(reading(facts), 'done')).toMatchObject({ before, name, after });
});

test.each([
  ['skill', '技能说明'], ['memory', '记忆'], ['agent', '智能体记录'], ['local', '会话文件'], ['vault', '资料'],
  ['attachment', '附件'], ['rule', '规则'], ['history', '执行历史'], ['session', '会话'], ['cfg', '配置'],
  ['security', '安全记录'], ['git', '仓库信息'], ['omp', '产品文档'], ['help', '帮助'], ['conflict', '冲突记录'],
  ['proc', '进程信息'], ['ssh', '远程资源'], ['issue', '议题'], ['pr', '拉取请求'], ['mr', '合并请求'], ['mcp', '外部资源'],
] satisfies [ReadSource, string][])('保留 %s 的协议身份', (source, topic) => {
  const target = `${source}://host/sub/path`;
  const tool = reading({ source, result: 'resource', target }, { snapshot: { path: '/tmp/generated', text: '内容' } });
  expect(readLabel(tool, 'done')).toMatchObject({ name: `${source}://host/path`, description: `查看了 ${target} 的${topic}` });
});

test('短名消歧不改变可访问说明，不暴露归档缓存或选择器', () => {
  const tool = reading({ source: 'archive', result: 'member', target: '/work/app/src.zip', member: 'src/main.ts', selector: '2-7' },
    { args: { path: 'src.zip:src/main.ts?token=secret' }, snapshot: { path: '/tmp/extracted/main.ts', text: '内容' } });
  expect(readLabel(tool, 'done', 'app/src.zip')).toMatchObject({ name: 'app/src.zip', after: '中的 main.ts',
    description: '查看了 /work/app/src.zip 中的 src/main.ts' });
});

test('进行中、停止及无路径失败不用假结果或路径占位', () => {
  const tool = reading({ source: 'file', target: 'src/a.ts', selector: '1-10' }, { status: 'running' });
  expect(readLabel(tool, 'running')).toMatchObject({ before: '正在读取', after: '' });
  expect(readLabel(tool, 'unfinished')).toMatchObject({ before: '读取', after: '未完成', description: '读取 src/a.ts 未完成' });
  const failure = reading({ source: 'file', result: 'error' }, { args: { path: '/temp/internal' }, status: 'error' });
  expect(readLabel(failure, 'error')).toMatchObject({ name: '', description: '读取失败 · 未返回错误详情。' });
});

test('旧快照不会由首尾行推断中间内容，也不会由文件名推断代码结构', () => {
  const snapshot = { path: 'D:\\src\\a.ts', text: 'first\nlast', start: 1, end: 9 };
  expect(readLabel(reading(undefined, { snapshot }), 'done').after).toBe('的第 1、9 行');
  const issue = { ...snapshot, rangeIssue: 'summary' as const };
  expect(readLabel(reading(undefined, { snapshot: issue }), 'done').description).toBe('浏览了 D:\\src\\a.ts 的结构 · 本次返回结构概览。');
  const facts: ReadFacts = { source: 'file', target: snapshot.path, result: 'lines', selector: '1-9' };
  expect(readLabel(reading(facts, { snapshot }), 'done').after).toBe('的内容');
});

test('旧记录的地址参数、库键和映射快照路径不进入说明', () => {
  const args = { path: 'https://name:secret@example.org:8443/a?token=secret#fragment' };
  const tool = reading(undefined, { args, snapshot: { path: '/tmp/a', text: '结果', result: true } });
  expect(readLabel(tool, 'done').description).toBe('查看了 https://example.org:8443/a 的读取结果');
  const mcp = reading(undefined, { args: { path: 'mcp://https%3A%2F%2Fname%3Asecret%40example.org/resource?q=secret' } });
  expect(readLabel(mcp, 'done')).toMatchObject({ name: 'mcp://example.org/resource', description: '查看了 mcp://https://example.org/resource 的读取结果' });
  const failure = reading(undefined, { status: 'error', args: { path: '库.db:users:private-key' }, output: '读取失败：库.db:users:private-key' });
  expect(readLabel(failure, 'error').description).toContain('读取 库.db 失败');
  expect(readLabel(failure, 'error').description).not.toContain('private-key');
});

test('大小限制不是部分读取，真实截断才写入结果句', () => {
  const read: ReadFacts = { source: 'file', result: 'text', target: '/logs/a.log' };
  const snapshot = { path: '/logs/a.log', text: '已有行', rangeIssue: { limitBytes: 256 * 1024 } };
  const tool = reading(read, { snapshot });
  expect(readLabel(tool, 'done')).toMatchObject({ after: '的内容', description: '查看了 /logs/a.log 的内容 · 文件超过 256 KiB，未保存全文，无法定位行号。' });
  expect(readLabel(reading({ ...read, truncated: true }), 'done').after).toBe('的部分内容');
});