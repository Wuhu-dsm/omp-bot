/** 核对模型实际收到的上下文和真实 SDK 会话日志，不通过桌面状态推断是否改发成功。 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const reminder = /^<system-reminder>\s*Today: \d{4}-\d\d-\d\d; current working directory: [^\n]*\s*<\/system-reminder>\s*/;
const text = value => typeof value === 'string' ? value : (value ?? []).flatMap(part => part.type === 'text' ? [part.text] : []).join('');

/** 保存每一个已验证的 HTTP 步骤；精确比对测试对话、工具名、顺序及结果是否跨边界出现。 */
export function modelRequests(provider, forbidden = []) {
  const checked = [];
  return {
    checked,
    async next(name, expected, receipts = []) {
      const deadline = performance.now() + 12_000;
      while (provider.calls.length <= checked.length && performance.now() < deadline) await delay(20);
      const body = provider.calls[checked.length];
      assert.ok(body, `${name}：没有到达模型的请求`);
      const steps = [];
      for (const m of body.messages) {
        if (m.role === 'user' || m.role === 'assistant') {
          const content = text(m.content).replace(reminder, '');
          if (m.role === 'user' || content.includes('改发·')) steps.push(content);
          for (const call of m.tool_calls ?? []) steps.push(`工具:${call.function.name}`);
        } else if (m.role === 'tool') {
          steps.push('工具结果');
        }
      }
      assert.deepEqual(steps, expected, `${name}：模型上下文有遗漏、重放、乱序或旧路径泄漏`);
      const toolResults = body.messages.filter(m => m.role === 'tool');
      assert.equal(toolResults.length, receipts.length, `${name}：工具结果数量错误`);
      for (const [index, tag] of receipts.entries()) {
        assert.ok(JSON.stringify(toolResults[index].content).includes(tag), `${name}：缺失第 ${index + 1} 项实际工具结果`);
      }
      const payload = JSON.stringify(body.messages);
      for (const tag of forbidden) assert.ok(!payload.includes(tag), `${name}：附带了未提交草稿或附件 ${tag}`);
      checked.push(name);
    },
    done() {
      assert.equal(provider.queue.length, 0, '有未被模型消费的验收步骤');
      assert.equal(provider.calls.length, checked.length, '交付了额外模型请求');
    },
  };
}

/** 从磁盘物理行解析活动分支，保留未选中的完整物理列表供断言。 */
export async function logTree(path) {
  const raw = await readFile(path, 'utf8');
  const [header, ...rows] = raw.trimEnd().split('\n').map(line => JSON.parse(line));
  const entries = rows.filter(entry => typeof entry.id === 'string');
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const leafOf = entry => Object.hasOwn(entry, 'activeLeafId') ? entry.activeLeafId : entry.id;
  let leaf = entries.length ? leafOf(entries.at(-1)) : null;
  if (leaf !== null && !byId.has(leaf)) leaf = entries.findLast(entry => leafOf(entry) === entry.id)?.id ?? null;
  const active = [];
  const visited = new Set();
  while (leaf != null) {
    assert.ok(!visited.has(leaf), '活动历史父链成环');
    const entry = byId.get(leaf);
    assert.ok(entry, `活动历史的父节点不存在：${leaf}`);
    visited.add(leaf);
    active.push(entry);
    leaf = entry.parentId;
  }
  active.reverse();
  const users = nodes => nodes.filter(e => e.type === 'message' && e.message.role === 'user');
  return { raw, header, entries, active, visited, users: users(active), allUsers: users(entries) };
}

/** 对比活动叶的主请求和插话，不使用相同文案推断条目身份。 */
export function checkUsers(tree, expected) {
  assert.deepEqual(tree.users.map(entry => text(entry.message.content).replace(reminder, '')), expected);
}

/** 让已切走的记录仍存在而不可能误落在当前祖先链。 */
export function checkDiscarded(tree, nodes) {
  for (const { id } of nodes) {
    assert.ok(tree.entries.some(entry => entry.id === id), `物理日志缺少旧节点：${id}`);
    assert.ok(!tree.visited.has(id), `旧节点仍在活动父链：${id}`);
  }
}

/** 独立冷历史只用于验证虚拟卸载，避免用多余的模型调用填满视口。 */
export async function seedLongHistory(agent, workspace, title, first) {
  const bucket = join(agent, 'sessions', 'edit-virtual');
  await mkdir(bucket, { recursive: true });
  const path = join(bucket, 'history.jsonl');
  const timestamp = new Date().toISOString();
  const rows = [{ type: 'session', version: 3, id: randomUUID(), cwd: workspace, title, timestamp }];
  let parentId = null;
  for (let i = 0; i < 24; i++) {
    const user = i === 0 ? first : `虚拟列表提问 ${i}`;
    for (const message of [{ role: 'user', content: user },
      { role: 'assistant', content: [{ type: 'text', text: `虚拟列表回复 ${i}` }] }]) {
      const id = rows.length.toString(16).padStart(8, '0');
      rows.push({ type: 'message', id, parentId, timestamp, message });
      parentId = id;
    }
  }
  const raw = rows.map(row => JSON.stringify(row)).join('\n') + '\n';
  await writeFile(path, raw);
  return { path, raw };
}
