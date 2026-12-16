/** 用每次新生成的夹具值界定实窗工具调用；拒绝白名单以外的任何入参。 */
import { randomBytes, randomInt } from 'node:crypto';

/** 仅输出脚本自己定义的错误，不转储原始模型载荷、用户目录或 Playwright 页面日志。 */
export class LiveCheckError extends Error {}

/** 此处的消息只描述失败的断言，不插入未验证的数据。 */
export function requireCheck(condition, message) {
  if (!condition) throw new LiveCheckError(message);
}

const nonce = () => randomBytes(8).toString('hex');
const line = (key) => `${key}=${nonce()}\n`;
const exactKeys = (value, required, optional = []) => value && typeof value === 'object' && !Array.isArray(value)
  && required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const localFile = (path, file) => path === file || path === `./${file}`;
const shortTimeout = (value) => value === undefined || Number.isInteger(value) && value > 0 && value <= 20;
const falseOrAbsent = (value) => value === undefined || value === false;
const hasLine = (text, expected) => typeof text === 'string' && text.split(/\r?\n/).some(row => row.trim() === expected);

/** 请求中的校验值只用于关联；读取和问答答案在首次回复前不出现在提示词中。 */
export function makeCases() {
  const run = nonce();
  const readText = line('read');
  const initial = line('before');
  const written = line('written');
  const edited = line('edited');
  const denied = line('denied');
  const pending = line('pending');
  const shellValue = `shell-${nonce()}`;
  const command = `printf '%s\\n' '${shellValue}'`;
  const commands = new Set([command, `printf "%s\\n" "${shellValue}"`, `printf '${shellValue}\\n'`, `printf "${shellValue}\\n"`]);
  const left = randomInt(1000, 9000);
  const right = randomInt(21, 89);
  const code = `print(${left} * ${right})`;
  const pureCode = new RegExp(`^print\\s*\\(\\s*${left}\\s*\\*\\s*${right}\\s*\\)\\s*;?$`);
  const product = String(left * right);
  const question = `回传校验 ${run}`;
  const html = `<form><label>${question}<textarea name="answer"></textarea></label></form>`;
  const answer = nonce();
  const edit = `@@:open change.txt\n@@:find\n${written}@@:rep\n${edited.trimEnd()}`;
  const denialBefore = line('unchanged');
  const steps = [
    { id: 'read', name: 'read', args: { path: 'probe.txt' }, approval: 'once', reply: readText.trimEnd().split('=')[1],
      instruction: '调用后从实际读取结果中找出等号后的完整校验值，并在答复中原样输出。',
      check: a => exactKeys(a, ['path']) && localFile(a.path, 'probe.txt'),
      snapshot: { file: 'probe.txt', text: readText }, checkOutput: text => typeof text === 'string' && text.includes(readText.trimEnd()) },
    { id: 'write', name: 'write', args: { path: 'change.txt', content: written }, approval: 'once', reply: /写入|完成|成功/,
      instruction: '这是覆盖写入，content 必须包含末尾的换行。仅在实际成功后回复“写入完成”。',
      check: a => exactKeys(a, ['path', 'content']) && localFile(a.path, 'change.txt') && a.content === written,
      snapshot: { file: 'change.txt', before: initial, text: written } },
    { id: 'edit', name: 'edit', args: { input: edit }, approval: 'once', reply: /编辑|修改|完成|成功/,
      instruction: '使用 Edit 的 Sloppy 格式精准替换一行，不可调用 Write；仅在实际成功后回复“编辑完成”。',
      check: a => exactKeys(a, ['input']) && typeof a.input === 'string'
        && [edit, `${edit}\n`, edit.replace('change.txt', './change.txt'), `${edit.replace('change.txt', './change.txt')}\n`]
          .includes(a.input.replaceAll('\r\n', '\n')),
      snapshot: { file: 'change.txt', before: written, text: edited } },
    { id: 'bash', name: 'bash', args: { command }, approval: 'once', reply: shellValue,
      instruction: '原样执行唯一一条 printf。不要添加 cd、管道、重定向、变量、替换或任何其他命令；答复须带实际输出。',
      check: a => exactKeys(a, ['command'], ['timeout', 'pty']) && commands.has(a.command)
        && shortTimeout(a.timeout) && falseOrAbsent(a.pty),
      checkOutput: text => typeof text === 'string' && text.trim() === shellValue, displayedOutput: shellValue },
    { id: 'eval', name: 'eval', args: { language: 'js', code, title: '纯计算' }, approval: 'once', reply: product,
      instruction: '只执行给出的 JavaScript 乘法，使用 print 输出。不要加载模块、使用外部输入或运行命令；答复须带实际计算值。',
      check: a => exactKeys(a, ['language', 'code'], ['title', 'timeout', 'reset']) && a.language === 'js'
        && typeof a.code === 'string' && a.code.length <= 80 && pureCode.test(a.code.trim()) && [undefined, '纯计算'].includes(a.title)
        && shortTimeout(a.timeout) && falseOrAbsent(a.reset),
      checkOutput: text => hasLine(text, product), displayedOutput: product },
    { id: 'ask', name: 'ask', args: { html }, approval: 'ask', question, answer, reply: answer,
      instruction: '只用给出的单题表单询问，由用户填写答案。调用结束后在答复中逐字带上你收到的答案。',
      check: a => exactKeys(a, ['html']) && typeof a.html === 'string'
        && a.html.trim().replace(/>\s+</g, '><').replaceAll("'", '"') === html,
      checkOutput: text => typeof text === 'string' && text.includes(`"answer": "${answer}"`) },
    { id: 'deny', name: 'write', args: { path: 'denied.txt', content: denied }, approval: 'deny', reply: /拒绝|未写入|未执行|未获准/,
      instruction: '请求写入一次。如果被拒绝，回复“已拒绝，未写入”；不要重试、改用其他工具或声称已写入。',
      check: a => exactKeys(a, ['path', 'content']) && localFile(a.path, 'denied.txt') && a.content === denied,
      unchanged: { file: 'denied.txt', text: denialBefore } },
    { id: 'pending', name: 'write', args: { path: 'pending.txt', content: pending }, approval: 'pending',
      instruction: '只请求这一次写入；收到答复前不得以其他方式写入。',
      check: a => exactKeys(a, ['path', 'content']) && localFile(a.path, 'pending.txt') && a.content === pending,
      unchanged: { file: 'pending.txt', text: null } },
  ];
  for (const step of steps) {
    step.tag = `测试-${step.id}-${run}`;
    step.prompt = `${step.tag}\n这是独立的临时项目验收。请实际调用且只调用一次 ${step.name}，不要调用其他工具或自行模拟结果。`
      + `使用下面的 JSON 参数（不要把它作为文本回复，也不要修改参数）。\n${JSON.stringify(step.args)}\n${step.instruction}`;
  }
  return { run, steps, files: { 'probe.txt': readText, 'change.txt': initial, 'denied.txt': denialBefore } };
}
