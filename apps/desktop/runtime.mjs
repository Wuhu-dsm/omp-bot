/** 本地启动与离屏验收使用同一宿主。Windows 任务栏可能直接从 EXE 取图。 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import electron from 'electron';

/** 只在首次启动或 Electron、图标变化时生成副本，不修改依赖目录中的程序。 */
async function windowsRuntime() {
  const source = dirname(electron);
  const icon = await readFile(join(import.meta.dirname, 'assets', 'omp-bot.ico'));
  const version = (await readFile(join(source, 'version'), 'utf8')).trim();
  const digest = createHash('sha256').update(icon).digest('hex').slice(0, 12);
  const root = join(import.meta.dirname, '../../dist/desktop-runtime');
  const runtime = join(root, `${version}-${process.arch}-${digest}`);
  const executable = join(runtime, 'omp-bot.exe');
  if (existsSync(executable)) return executable;

  const { Data, NtExecutable, NtExecutableResource, Resource } = await import('resedit');
  const exe = NtExecutable.from(await readFile(electron));
  const resources = NtExecutableResource.from(exe);
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries);
  if (groups.length !== 1) throw new Error('无法定位 Electron 主图标');
  const images = Data.IconFile.from(icon).icons.map(item => item.data);
  Resource.IconGroupEntry.replaceIconsForResource(resources.entries, groups[0].id, groups[0].lang, images);
  for (const info of Resource.VersionInfo.fromEntries(resources.entries)) {
    for (const language of info.getAllLanguagesForStringValues()) {
      info.setStringValues(language, {
        FileDescription: 'omp-bot', ProductName: 'omp-bot', InternalName: 'omp-bot', OriginalFilename: 'omp-bot.exe',
      });
    }
    info.outputToResourceEntries(resources.entries);
  }
  resources.outputResource(exe);

  // 完整目录一次发布，避免并发启动读到尚未写好的程序或动态库。
  await mkdir(root, { recursive: true });
  const staging = await mkdtemp(join(root, 'build-'));
  try {
    await cp(source, staging, { recursive: true, filter: path => path !== electron && path !== join(source, 'log') });
    await writeFile(join(staging, 'omp-bot.exe'), new Uint8Array(exe.generate()));
    await rename(staging, runtime);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    if (!existsSync(executable)) throw error;
  }
  return executable;
}

/** 当前平台实际运行的桌面程序。 */
export const desktopExecutable = process.platform === 'win32' ? await windowsRuntime() : electron;
