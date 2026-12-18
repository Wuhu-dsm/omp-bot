import { expect, test } from 'bun:test';
import { link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AdvisorSettingsChange, AdvisorSettingsDocument, AdvisorSettingsSnapshot } from '@omp-bot/protocol';

const entry = fileURLToPath(new URL('../main.ts', import.meta.url));

type Reply = { ok: true; result: AdvisorSettingsSnapshot } | { ok: false; error: string };

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'omp-advisor-settings-'));
  const agentDir = join(root, 'agent');
  const project = join(root, 'project');
  const decoy = join(root, 'different-profile');
  await Promise.all([mkdir(agentDir), mkdir(project), mkdir(decoy)]);
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: root, USERPROFILE: root,
    APPDATA: root, LOCALAPPDATA: root, XDG_CONFIG_HOME: root, XDG_CACHE_HOME: root, XDG_DATA_HOME: root,
    XDG_STATE_HOME: root, TEMP: root, TMP: root, TMPDIR: root, PI_CODING_AGENT_DIR: decoy };
  async function call(change: AdvisorSettingsChange, cwd = project): Promise<Reply> {
    const proc = Bun.spawn([process.execPath, '--no-env-file', entry, '--agent-settings', agentDir], {
      cwd, env, stdin: new Blob([JSON.stringify(change)]), stdout: 'pipe', stderr: 'pipe', windowsHide: true, timeout: 15_000,
    });
    const [code, raw, stderr] = await Promise.all([
      proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text(),
    ]);
    if (code !== 0) throw new Error(stderr || `Worker 退出：${code}`);
    return JSON.parse(raw) as Reply;
  }
  async function snapshot(change: AdvisorSettingsChange = { type: 'advisor_read' }, cwd = project) {
    const result = await call(change, cwd);
    if (!result.ok) throw new Error(result.error);
    return result.result;
  }
  return { root, agentDir, project, decoy, env, call, snapshot, close: () => rm(root, { recursive: true, force: true }) };
}

test('外部修改后不用旧修订覆盖，也不把路径返回给页面', async () => {
  const { project, call, snapshot, close } = await fixture();
  try {
    const path = join(project, 'WATCHDOG.yml');
    await writeFile(path, 'advisors:\n  - name: before\n');
    const { layers } = await snapshot();
    const newer = 'advisors:\n  - name: modified\n';
    await writeFile(path, newer);
    const reply = await call({ type: 'advisor_save', scope: 'project', revision: layers.project.revision,
      document: { advisors: [{ name: 'stale-edit' }] } });
    expect(reply).toEqual({ ok: false, error: expect.stringContaining('已在外部变更') });
    expect(JSON.stringify(reply)).not.toContain(project);
    expect(await readFile(path, 'utf8')).toBe(newer);
  } finally { await close(); }
}, 20_000);

test('损坏或有无法保留的内容的名册为只读，不能覆盖原文件', async () => {
  const { root, agentDir, project, call, snapshot, close } = await fixture();
  try {
    const corrupt = join(agentDir, 'WATCHDOG.yml');
    const lossy = join(project, 'WATCHDOG.yml');
    const broken = 'advisors: [\n';
    const unsupported = '# 手写注释\nadvisors:\n  - name: existing\n    newSdkField: keep-me\n';
    await Promise.all([writeFile(corrupt, broken), writeFile(lossy, unsupported)]);
    const { layers } = await snapshot();
    expect(layers.user.blocked).toContain('格式无效');
    expect(layers.project.blocked).toContain('无法无损保存');
    expect(layers.project.document.advisors).toEqual([{ name: 'existing' }]);
    for (const scope of ['user', 'project'] as const) {
      const reply = await call({ type: 'advisor_save', scope, revision: layers[scope].revision, document: { advisors: [] } });
      expect(reply).toEqual({ ok: false, error: layers[scope].blocked! });
      expect(JSON.stringify(reply)).not.toContain(root);
    }
    expect(await readFile(corrupt, 'utf8')).toBe(broken);
    expect(await readFile(lossy, 'utf8')).toBe(unsupported);
  } finally { await close(); }
}, 20_000);

test('总开关只保存于宿主指定用户目录，不替换项目、角色或其他顾问设置', async () => {
  const { agentDir, decoy, project, snapshot, close } = await fixture();
  try {
    await mkdir(join(project, '.omp'));
    const projectConfig = join(project, '.omp', 'config.yml');
    const decoyConfig = join(decoy, 'config.yml');
    const userConfig = join(agentDir, 'config.yaml');
    const oppositeLayer = 'advisor:\n  enabled: false\n';
    await Promise.all([
      writeFile(projectConfig, oppositeLayer), writeFile(decoyConfig, oppositeLayer),
      writeFile(userConfig, 'advisor:\n  enabled: false\n  reviewInterval: 3\nmodelRoles:\n  advisor: fixture/role\n'),
    ]);
    const saved = await snapshot({ type: 'advisor_toggle', enabled: true });
    expect(saved.enabled).toBe(true);
    expect(saved).not.toHaveProperty('effectiveEnabled');
    expect(saved).not.toHaveProperty('tools');
    expect((await snapshot()).enabled).toBe(true);
    expect(Bun.YAML.parse(await readFile(userConfig, 'utf8'))).toEqual({
      advisor: { enabled: true, reviewInterval: 3 }, modelRoles: { advisor: 'fixture/role' },
    });
    expect(await readFile(projectConfig, 'utf8')).toBe(oppositeLayer);
    expect(await readFile(decoyConfig, 'utf8')).toBe(oppositeLayer);
  } finally { await close(); }
}, 20_000);

test('原生仓库根与 .yaml 编辑路径生效；同名覆盖、原生字段及工具继承语义不串层', async () => {
  const { agentDir, project, env, snapshot, call, close } = await fixture();
  try {
    const nested = join(project, 'nested');
    await mkdir(nested);
    const git = Bun.spawnSync(['git', 'init', '--quiet'], { cwd: project, env, windowsHide: true });
    expect(git.exitCode).toBe(0);
    const globalPath = join(agentDir, 'WATCHDOG.yml');
    const projectPath = join(project, 'WATCHDOG.yaml');
    const globalText = 'instructions: global baseline\nadvisors:\n  - name: same\n    model: fixture/global\n    tools: [read]\n  - name: only-global\n';
    await Promise.all([
      writeFile(globalPath, globalText),
      writeFile(projectPath, 'instructions: project baseline\nmaxNotesPerUpdate: 5\nadvisors:\n  - name: same\n    model: fixture/project:high\n    enabled: false\n    reviewMode: agent-end\n    syncBacklog: 3\n    scope: subagent\n    maxNotesPerUpdate: 7\n    includeReasoning: false\n  - name: empty\n    tools: []\n'),
    ]);
    const state = await snapshot(undefined, nested);
    expect(state.sharedInstructions).toBe('global baseline\n\nproject baseline');
    expect(state.effective).toEqual([
      { name: 'same', source: 'project', model: 'fixture/project:high' },
      { name: 'only-global', source: 'user' }, { name: 'empty', source: 'project' },
    ]);
    const { document, revision } = state.layers.project;
    expect(document.advisors[0]).not.toHaveProperty('tools');
    expect(document.advisors[1]?.tools).toEqual([]);
    const changed = { ...document, advisors: document.advisors.map(advisor => ({ ...advisor, reviewInterval: 2 })) };
    const saved = await snapshot({ type: 'advisor_save', scope: 'project', revision, document: changed }, nested);
    const expected: AdvisorSettingsDocument = { instructions: 'project baseline', maxNotesPerUpdate: 5, advisors: [
      { name: 'same', model: 'fixture/project:high', enabled: false, reviewMode: 'agent-end', reviewInterval: 2,
        syncBacklog: '3', scope: 'subagent', maxNotesPerUpdate: 7, includeReasoning: false },
      { name: 'empty', tools: [], reviewInterval: 2 },
    ] };
    expect(saved.layers.project.document).toEqual(expected);
    expect(Bun.YAML.parse(await readFile(projectPath, 'utf8'))).toEqual(expected);
    expect(await readFile(globalPath, 'utf8')).toBe(globalText);
    expect(await call({ type: 'advisor_save', scope: 'project', revision: saved.layers.project.revision,
      document: { advisors: [{ name: 'Same' }, { name: 'same!' }] } }, nested)).toEqual({
      ok: false, error: expect.stringContaining('等同名称'),
    });
    const inherited = await snapshot({ type: 'advisor_save', scope: 'project', revision: saved.layers.project.revision,
      document: { advisors: [] } }, nested);
    expect(await Bun.file(projectPath).exists()).toBe(false);
    expect(inherited.effective).toEqual([
      { name: 'same', source: 'user', model: 'fixture/global' }, { name: 'only-global', source: 'user' },
    ]);
  } finally { await close(); }
}, 20_000);

test('冷设置预览不跟随 WATCHDOG 链接，也不向页面展开导入文件', async () => {
  const { root, agentDir, project, snapshot, close } = await fixture();
  try {
    const foreign = join(root, 'external.yml');
    await writeFile(foreign, 'instructions: private fixture content\n');
    await link(foreign, join(project, 'WATCHDOG.yml'));
    await writeFile(join(agentDir, 'WATCHDOG.yml'), 'instructions: "@../external.yml"\nadvisors:\n  - name: raw\n');
    const state = await snapshot();
    expect(state.layers.project.blocked).toContain('无法安全');
    expect(state.layers.user.document.instructions).toBe('@../external.yml');
    expect(state).not.toHaveProperty('sharedInstructions');
    expect(JSON.stringify(state)).not.toContain('private fixture content');
  } finally { await close(); }
}, 20_000);
