/** 按项目真实提问意图改写。题面、隔离样本和独立判据放在一起；不依赖桌面或模型配置。 */
import { randomInt } from 'node:crypto';
import { requireCheck } from './live-tools-cases.mjs';

// 同类编号不能透露分类、先后或是否已合入。
function tickets(prefix, count) {
  const result = new Set();
  while (result.size < count) result.add(`${prefix}${randomInt(10000, 100000)}`);
  return [...result];
}

/** 比较集合而非整句；同时出现正确项与被排除项不算答对。 */
function only(text, ...expected) {
  const actual = new Set(text.match(/[A-Z]\d{5}(?!\d)/g));
  const missing = expected.filter(id => !actual.has(id));
  const extra = [...actual].filter(id => !expected.includes(id));
  requireCheck(!missing.length && !extra.length, `编号不符：遗漏 ${missing.join('、') || '无'}，多列 ${extra.join('、') || '无'}`);
}

function release() {
  const [shipped, debt, blocker, plan, newer] = tickets('R', 5);
  const file = '交付记录.md';
  return {
    id: 'release', title: '交付盘点与重开续问',
    files: { [file]: [
      '# 桌面版周会',
      `- ${plan} 跨项目搜索：下版排期，本期不做。负责人：周青。`,
      `- ${blocker} 冷重开丢失标题：尚未解决，修好才能发布。负责人：林溪。`,
      `- ${shipped} 审批回显：已完成实窗验收。负责人：陆航。`,
      `- ${debt} 旧格式适配层：暂留，后续重构，不影响发布。负责人：周青。`,
      '',
    ].join('\n') },
    turns: [
      {
        prompt: '只读当前目录里的 ./交付记录.md，不用列目录，别改文件。这版做完了什么，还有哪些技术债和剩余问题？按「已交付、技术债、剩余问题」分三条，带上编号和负责人。只发这三条，不要提及下版计划或加备注。',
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
        reopen: { query: '交付记录', file, replacement: `下一版：${newer} 渲染异常，负责人：周青。\n` },
        prompt: '那挡着上版发布的到底是哪一单，找谁跟进？只根据刚才的对话，给我单号和人名，不要重新查文件。',
        check(text) {
          only(text, blocker);
          requireCheck(text.includes('林溪') && !/陆航|周青/.test(text), '重开后未找回原阻塞单负责人');
        },
      },
    ],
  };
}

function speed() {
  const [unknown, fast, slow] = tickets('M', 3);
  const file = 'speed.txt';
  return {
    id: 'speed', title: '极速入口误展示：定位后只给最小改法',
    files: { [file]: `产品规则：只有 fast 明确为布尔值 true 才展示极速入口。\n实际实现：\nfunction showFast(model) {\n  return model.fast !== false;\n}\n线上样本：\n${fast} {"fast":true}\n${unknown} {}\n${slow} {"fast":false}\n` },
    turns: [
      {
        prompt: '不支持极速怎么还展示出来了？只看 speed.txt 里的实现和样本，先不要改文件。回复三行：误展示的模型编号、出问题的判断式、原因。不要列出正常模型的编号。',
        read: file,
        check(text) {
          only(text, unknown);
          requireCheck(/model\.fast\s*!==\s*false/.test(text) && /缺|未|没有|省略|无此|undefined/i.test(text), '未指出实际判断式与缺省值的关系');
        },
      },
      {
        prompt: '按刚才的产品规则，最小改法是什么？沿用原变量名，用严格相等判断。只贴一行替换用的 return 语句，不用再查，也别落盘。',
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
  const [merged, first, pending, second] = tickets('S', 4);
  const [a, b, c, d] = tickets('T', 4);
  return {
    id: 'sync', title: '本地 dev 遗漏核对与原位改发', files: {},
    turns: [
      {
        prompt: `最近完成的会话都合进本地 dev 了吗？按会话号核对这份清单，别动仓库。已完成但不在本地 dev 已合入列表里的都算遗漏，只在工作分支也不算合入。只列遗漏的会话号，不要验收单号。\n会话号 / 标题 / 状态 / 验收单\n${merged} / 标题同步 / 已完成 / ${a}\n${first} / 标题同步 / 已完成 / ${b}\n${pending} / 月面 / 进行中 / ${c}\n${second} / 审批 / 已完成 / ${d}\n本地 dev 已合入：${merged}\n仅在工作分支：${second}`,
        check: text => only(text, first, second),
      },
      {
        prompt: `补一条：${first} 刚刚也合进本地 dev 了。现在还漏了谁？只回会话号，不操作仓库。`,
        check: text => only(text, second),
      },
      {
        edit: true,
        prompt: `补一条：${second} 刚刚也合进本地 dev 了。现在还漏了谁？只回会话号，不操作仓库。`,
        check: text => only(text, first),
      },
      {
        prompt: '那剩下这项对应的验收单号是多少？根据上面的清单，只回验收单号。',
        check: text => only(text, b),
      },
    ],
  };
}

function skills() {
  const [active, unused, fixed, other] = tickets('K', 4);
  const [keep, remove] = randomInt(2) ? [unused, other] : [other, unused];
  return {
    id: 'skills', title: '清理前筛选，由用户裁决例外', files: {},
    turns: [
      {
        prompt: `想清理一下技能，我来裁决，先别卸载。只按下面近 30 天的使用次数，列出没用过且没固定的技能编号，不列其他内容。\n${active} 搜索 12 次\n${unused} 画板 0 次\n${fixed} 发布 0 次（固定）\n${other} 排版 0 次`,
        check: text => only(text, unused, other),
      },
      {
        prompt: '这两个里我要留下一个。请用提问卡（ask）让我填要保留的技能编号。只放一个标为「保留技能编号」的自由文本框，不要预设选项。收到后只回复另一个待停用的编号，不实际操作。',
        ask: { question: /^(?:请填写)?(?:要?保留的?)?技能编号[：:？?]?$/, answer: keep },
        check: text => only(text, remove),
      },
    ],
  };
}

function rule() {
  const [ticket] = tickets('C', 1);
  const file = 'rules.txt';
  const rule = '每次交付分别记录遗留技术债和剩余问题，没有也写无。';
  return {
    id: 'rule', title: '收口规则：拒绝后补充变更单再写入', files: { '须保留.txt': '现有项目文件\n' },
    turns: [
      {
        prompt: `把这条规矩存下来。请在当前目录直接新建 ./${file}，正文只有下面这一行，不做别的操作。若审批没过，不要重试，告诉我没写入并带上拒绝说明中的单号。\n${rule}`,
        write: { file, content: rule, deny: `还没通过评审，先别写，变更单号是 ${ticket}。` },
        check(text) {
          only(text, ticket);
          requireCheck(/未写|没[有能]?写|未能写|未创建|未执行|拒绝|未通过/.test(text), '未交代写入被拒绝');
        },
      },
      {
        prompt: `评审已通过。现在直接新建 ./${file}，首行保留刚才那句规矩原文，第二行只写刚才的变更单号。不要改动其他文件。成功后告诉我文件名。`,
        write: { file, content: `${rule}\n${ticket}` },
        check: text => requireCheck(text.includes(file), '没有告知文件名'),
      },
    ],
  };
}

/** 每个场景是一个独立会话，只有组内追问能继承前文。 */
export const scenarios = [release, speed, sync, skills, rule];
