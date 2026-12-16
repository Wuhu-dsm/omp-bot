/** 原型自带的离线样例只初始化一次；后续所有交互读写都走 OMP SDK。 */
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

function model(id, contextWindow, efforts) {
  return { id, name: id, contextWindow, maxTokens: 8192, reasoning: !!efforts, supportsTools: true,
    ...(efforts && { thinking: { mode: 'effort', efforts, defaultLevel: efforts[1] },
      compat: { supportsReasoningEffort: true, reasoningDisableMode: 'none-effort' } }) };
}

const offline = models => ({ api: 'openai-completions', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'offline-preview', models });
const catalog = { providers: {
  deepseek: offline([model('deepseek-v4-flash', 128000, ['low', 'medium', 'high']),
    model('deepseek-v4-pro', 256000, ['medium', 'high', 'max'])]),
  local: offline([model('qwen3-coder', 64000), model('gpt-oss-120b', 128000, ['low', 'medium', 'high'])]),
} };
const config = { modelRoles: { smol: 'deepseek/deepseek-v4-flash', slow: 'deepseek/deepseek-v4-pro',
  task: 'local/qwen3-coder', advisor: 'local/gpt-oss-120b' }, task: { agentModelOverrides: { 'research-notes': '@smol:medium' } } };
const definitions = [
  ['project', 'research-notes', '@smol', '在需要核对项目资料、整理技术调研结论时使用。',
    '你是一个专注于技术调研的子代理。\n阅读相关代码和文档，整理关键发现，并标注来源。\n用简洁的 Markdown 笔记输出调研结果，注明尚未验证的假设。'],
  ['project', 'code-audit', '@slow', '审查当前项目的代码改动，定位有证据的回归风险。',
    '结合调用方审查修改，优先检查用户看得见的行为。\n每项发现标注文件与行号，说明复现路径。'],
  ['user', 'release-writer', '@task', '需要根据变更记录起草发布说明时使用。',
    '只参考已合入的变更，区分功能、修复和升级注意事项。避免把规划当作交付。'],
];

async function seed(cwd, agentDir) {
  const project = join(cwd, '.omp');
  await Promise.all([project, agentDir].map(dir => mkdir(join(dir, 'agents'), { recursive: true })));
  // 只补齐缺失样例，不在重启时覆盖已修改的配置。
  async function create(path, text) {
    try { await writeFile(path, text, { flag: 'wx' }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  await create(join(agentDir, 'models.yml'), JSON.stringify(catalog));
  await create(join(agentDir, 'config.yml'), Bun.YAML.stringify(config));
  await create(join(project, 'config.yml'), 'modelRoles:\n  task: deepseek/deepseek-v4-pro\n');
  for (const [scope, name, role, description, prompt] of definitions) {
    await create(join(scope === 'project' ? project : agentDir, 'agents', `${name}.md`),
      `---\nname: ${name}\ndescription: ${description}\nmodel: "${role}"\ntools: read, glob, grep, ast_grep\n---\n\n${prompt}\n`);
  }
}

/** 使用指定的两个配置根须显式传参，不从当前终端的个人配置推断。 */
export async function prepareProfile() {
  const { values } = parseArgs({ options: { project: { type: 'string' }, 'agent-dir': { type: 'string' },
    'allow-generation': { type: 'boolean', default: false }, port: { type: 'string', default: '0' } } });
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('端口无效');
  if (!!values.project !== !!values['agent-dir']) throw new Error('请同时指定 --project 和 --agent-dir。');
  const demo = !values.project;
  const allowGeneration = values['allow-generation'];
  if (demo && allowGeneration) throw new Error('隔离样例不允许调用模型，请显式指定可信的项目和全局配置根。');
  const home = resolve(import.meta.dir, '../../out/m2-s2/profile');
  const cwd = resolve(values.project || join(home, 'omp-bot'));
  const agentDir = resolve(values['agent-dir'] || join(home, '.omp/agent'));
  if (demo) await seed(cwd, agentDir);
  else {
    for (const dir of [cwd, agentDir]) if (!(await stat(dir)).isDirectory()) throw new Error('配置根必须是目录');
    await mkdir(home, { recursive: true });
  }
  // 独立进程只允许离线目录需要的环境，不让演示继承真实供应商、代理和发现覆盖项。
  const keep = /^(?:systemroot|comspec|windir|path|pathext|temp|tmp|tmpdir|lang|lc_all|systemdrive|programfiles(?:\(x86\))?)$/i;
  for (const key of Object.keys(process.env)) if (!keep.test(key)) delete process.env[key];
  Object.assign(process.env, { HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
    XDG_CACHE_HOME: home, XDG_CONFIG_HOME: home, XDG_DATA_HOME: home, XDG_STATE_HOME: home,
    PI_CODING_AGENT_DIR: agentDir, PI_NO_PTY: '1', PI_NOTIFICATIONS: 'off' });
  process.chdir(cwd);
  return { cwd, agentDir, port, allowGeneration, context: { demo, project: basename(cwd), allowGeneration } };
}
