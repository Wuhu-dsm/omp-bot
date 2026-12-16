/** 手工题面和样例在 docs/prompts；这里只维护自动化操作与独立判据。 */
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { requireCheck } from './live-tools-cases.mjs';

const root = new URL('../../../docs/prompts/', import.meta.url);
const read = name => readFileSync(new URL(name, root), 'utf8').replaceAll('\r\n', '\n');
const sections = read('README.md').split(/^## /m).slice(1);

/** 只取可复制块。一次生成中同一编号在文件、提问、改发和判据里始终相同。 */
function material(id, count, file) {
  const suffix = ` · \`${id}\``;
  const section = sections.find(s => s.split('\n', 1)[0].endsWith(suffix));
  requireCheck(section, `缺少手工场景 ${id}`);
  const title = section.slice(0, section.indexOf('\n') - suffix.length);
  const ids = new Map();
  const used = new Set();
  const vary = text => text.replace(/[A-Z]\d{5}(?!\d)/g, key => {
    if (!ids.has(key)) {
      let value;
      do { value = `${key[0]}${randomInt(10000, 100000)}`; } while (used.has(value));
      used.add(value);
      ids.set(key, value);
    }
    return ids.get(key);
  });
  const files = file ? { [file]: vary(read(`样例项目/${file}`)) } : {};
  const prompts = [];
  const actions = [];
  for (const [, type, body] of section.matchAll(/^```(text)?\n([\s\S]*?)\n```$/gm)) {
    (type ? prompts : actions).push(vary(body));
  }
  requireCheck(prompts.length === count && actions.length === Number(id === 'rule' || id === 'release'), `${id} 的消息或操作块数量不符`);
  const ticket = key => {
    requireCheck(ids.has(key), `${id} 的样本缺少判据编号 ${key}`);
    return ids.get(key);
  };
  return { group: { id, title, files }, prompts, action: actions[0], ticket };
}

/** 比较集合而非整句；同时出现正确项与被排除项不算答对。 */
function only(text, ...expected) {
  const actual = new Set(text.match(/[A-Z]\d{5}(?!\d)/g));
  const missing = expected.filter(id => !actual.has(id));
  const extra = [...actual].filter(id => !expected.includes(id));
  requireCheck(!missing.length && !extra.length, `编号不符：遗漏 ${missing.join('、') || '无'}，多列 ${extra.join('、') || '无'}`);
}

function release() {
  const file = '交付记录.md';
  const { group, prompts, action, ticket } = material('release', 2, file);
  const [shipped, debt, blocker] = ['R90198', 'R70324', 'R31636'].map(ticket);
  return {
    ...group,
    turns: [
      {
        prompt: prompts[0],
        read: file,
        check(text) {
          only(text, shipped, debt, blocker);
          const rows = text.split(/(?=已交付|技术债|剩余问题)/);
          for (const [label, id, who] of [['已交付', shipped, '陆航'], ['技术债', debt, '周青'], ['剩余问题', blocker, '林溪']]) {
            const row = rows.find(line => line.startsWith(label));
            requireCheck(row?.includes(who), `${label}负责人不符`);
            only(row, id);
          }
        },
      },
      {
        reopen: { query: '交付记录', file, replacement: `${action}\n` },
        prompt: prompts[1],
        check(text) {
          only(text, blocker);
          requireCheck(text.includes('林溪') && !/陆航|周青/.test(text), '重开后未找回原阻塞单负责人');
        },
      },
    ],
  };
}

function speed() {
  const file = 'speed.txt';
  const { group, prompts, ticket } = material('speed', 2, file);
  const unknown = ticket('M60542');
  return {
    ...group,
    turns: [
      {
        prompt: prompts[0],
        read: file,
        check(text) {
          only(text, unknown);
          requireCheck(/model\.fast\s*!==\s*false/.test(text) && /缺|未|没有|省略|无此|undefined/i.test(text), '未指出实际判断式与缺省值的关系');
        },
      },
      {
        prompt: prompts[1],
        check(text, code) {
          const body = /^return\s+(.+?)\s*;?$/.exec((code ?? text).trim())?.[1];
          const expr = body?.replace(/^\(\s*(.+?)\s*\)$/, '$1');
          requireCheck(/^(?:model\.fast\s*===\s*true|true\s*===\s*model\.fast)$/.test(expr), '修正没有限定为显式支持极速');
        },
      },
    ],
  };
}

function sync() {
  const { group, prompts, ticket } = material('sync', 4);
  const [first, second, acceptance] = ['S80630', 'S60993', 'T81913'].map(ticket);
  return {
    ...group,
    turns: [
      { prompt: prompts[0], check: text => only(text, first, second) },
      { prompt: prompts[1], check: text => only(text, second) },
      { prompt: prompts[2], edit: true, check: text => only(text, first) },
      { prompt: prompts[3], check: text => only(text, acceptance) },
    ],
  };
}

function skills() {
  const { group, prompts, ticket } = material('skills', 2);
  const [unused, other] = ['K73421', 'K29725'].map(ticket);
  const [keep, remove] = randomInt(2) ? [unused, other] : [other, unused];
  return {
    ...group,
    turns: [
      { prompt: prompts[0], check: text => only(text, unused, other) },
      {
        prompt: prompts[1],
        ask: { question: /^(?:请填写)?(?:要?保留的?)?技能编号[：:？?]?$/, answer: keep },
        check: text => only(text, remove),
      },
    ],
  };
}

function rule() {
  const { group, prompts, action, ticket } = material('rule', 2, '须保留.txt');
  const change = ticket('C78813');
  const file = 'rules.txt';
  const rule = prompts[0].split('\n').at(-1);
  return {
    ...group,
    turns: [
      {
        prompt: prompts[0],
        write: { file, content: rule, deny: action },
        check(text) {
          only(text, change);
          requireCheck(/未写|没[有能]?写|未能写|未创建|未执行|拒绝|未通过/.test(text), '未交代写入被拒绝');
        },
      },
      {
        prompt: prompts[1],
        write: { file, content: `${rule}\n${change}` },
        check: text => requireCheck(text.includes(file), '没有告知文件名'),
      },
    ],
  };
}

/** 每个场景是一个独立会话，只有组内追问能继承前文。 */
export const scenarios = [release, speed, sync, skills, rule];
