import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { LOCKED_OMP_VERSION } from '@omp-bot/protocol';
import { slashCatalog, lookupSlash } from '../../../../../apps/desktop/src/renderer/composer/actions/catalog';

const require = createRequire(import.meta.url);

test('桌面完整命令、所有别名及仅终端条目与锁定 SDK 的真实注册表一致', async () => {
  const metadata = require.resolve('@oh-my-pi/pi-coding-agent/package.json');
  expect((await Bun.file(metadata).json()).version).toBe(LOCKED_OMP_VERSION);
  const source = join(dirname(metadata), 'src', 'slash-commands', 'builtin-registry.ts');
  // 执行真实注册表而非按源码正则数名称；导入发生在短命、无真实配置或密钥的子进程。
  const profile = await mkdtemp(join(tmpdir(), 'omp-slash-inventory-'));
  try {
    const env: Record<string, string> = {};
    for (const key of ['SystemRoot', 'WINDIR', 'PATH']) if (process.env[key]) env[key] = process.env[key];
    for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'OMP_AGENT_DIR', 'PI_CODING_AGENT_DIR',
      'PI_NATIVES_DIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'TEMP', 'TMP', 'TMPDIR']) env[key] = profile;
    const script = `
      const { BUILTIN_SLASH_COMMANDS_INTERNAL, lookupBuiltinSlashCommand } = await import(${JSON.stringify(source)});
      const rows = BUILTIN_SLASH_COMMANDS_INTERNAL.map(({ name, aliases = [], handle }) => ({ name, aliases, tuiOnly: !handle }));
      const aliases = rows.flatMap(row => row.aliases.map(alias => [alias, lookupBuiltinSlashCommand(alias)?.name]));
      console.log(JSON.stringify({ rows, aliases }));
    `;
    const child = Bun.spawn([process.execPath, '--no-env-file', '-e', script], { cwd: profile, env, stdout: 'pipe', stderr: 'ignore' });
    const [output, exit] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    expect(exit).toBe(0);
    const native = JSON.parse(output);
    expect(slashCatalog.map(({ name, aliases, tuiOnly }) => ({ name, aliases, tuiOnly }))).toEqual(native.rows);
    for (const [alias, name] of native.aliases) expect(lookupSlash(alias)?.name).toBe(name);
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
}, 15_000);
