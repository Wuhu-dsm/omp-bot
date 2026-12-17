/** 主窗口输入聚合：授权、剪贴板和文件名补全都不激活会话。 */
import { app, dialog, nativeImage, type BrowserWindow, type OpenDialogOptions } from 'electron';
import type { ProviderScope } from '@omp-bot/protocol';
import type { ComposerAsset, InputApi, InputFile } from '../shared/input';
import { InputAssets } from './input-assets';
import { createInputClipboard } from './input-clipboard';
import { imageMime, imageUrl } from './input-files/media';
import { pruneStaleInputStaging } from './input-files/staging';
import { searchInputs } from './input-search';

function thumbnail(bytes: Buffer): string | undefined {
  const format = imageMime(bytes);
  // 小图也可直接显示，GIF 保留动画；不要求系统缩略图器再次访问原始磁盘路径。
  if (bytes.length <= 96 * 1024) return imageUrl(bytes);
  if (format === 'image/png' && (bytes.readUInt32BE(16) > 8_192 || bytes.readUInt32BE(20) > 8_192)) return;
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) return;
  const { width, height } = image.getSize();
  if (Math.max(width, height) <= 112) return image.toDataURL();
  return image.resize(width >= height ? { width: 112 } : { height: 112 }).toDataURL();
}

/** 渲染器只持有 File 对象；预加载转换后的本机路径是聚合层独有的入参。 */
type MainInputApi = Omit<InputApi, 'drop'> & {
  /** 预加载解析后的真实拖入地址。 */ drop(scope: ProviderScope, paths: string[]): Promise<InputFile[]>;
};

/** 绑定单一窗口的输入授权与外部来源，随窗口撤销。 */
export function createInputs(win: BrowserWindow, resolveWorkspace: (scope: ProviderScope) => Promise<string>,
  workerExecutable: string, agentDir: string) {
  const tempRoot = app.getPath('temp');
  void pruneStaleInputStaging(tempRoot).catch(() => undefined);
  const assets = new InputAssets(resolveWorkspace, { temporaryRoot: tempRoot, thumbnail });
  const clipboard = createInputClipboard({
    workerExecutable, agentDir, resolveWorkspace,
    adopt: assets.adopt.bind(assets), stage: assets.stage.bind(assets), read: assets.read.bind(assets),
  });
  let activeSearch: AbortController | undefined;
  const cancelSearch = () => {
    activeSearch?.abort();
    activeSearch = undefined;
  };
  const actions = {
    async search(scope, query) {
      if (!scope.cwd || typeof query !== 'string') return [];
      cancelSearch();
      const controller = activeSearch = new AbortController();
      let cwd: string;
      try { cwd = await resolveWorkspace(scope); }
      catch { return []; }
      if (controller.signal.aborted) return [];
      try {
        return await searchInputs(cwd, query, { signal: controller.signal });
      } catch {
        if (controller.signal.aborted) return [];
        throw new Error('无法读取当前工作区的文件名');
      } finally {
        if (activeSearch === controller) activeSearch = undefined;
      }
    },
    pick: (scope, kind) => assets.pick(scope, async () => {
      if (kind !== 'file' && kind !== 'folder') throw new Error('附件选择类型无效');
      const properties: OpenDialogOptions['properties'] = kind === 'folder'
        ? ['openDirectory', 'dontAddToRecent'] : ['openFile', 'multiSelections', 'dontAddToRecent'];
      const selected = await dialog.showOpenDialog(win, { title: kind === 'folder' ? '添加附件目录' : '添加附件文件', properties });
      return selected.canceled ? [] : selected.filePaths;
    }),
    drop: assets.adopt.bind(assets),
    children: assets.children.bind(assets),
    image: assets.image.bind(assets),
    paste: clipboard.paste,
    copy: clipboard.copy,
  } satisfies MainInputApi;
  return {
    actions,
    moveDraft: assets.moveDraft.bind(assets),
    resolve: (scope: ProviderScope, files: ComposerAsset[]) => assets.resolve(scope, files),
    releaseSnapshots: (ids: readonly string[]) => assets.releaseSnapshots(ids),
    reset() {
      cancelSearch();
      assets.reset();
    },
    async dispose() {
      cancelSearch();
      clipboard.dispose();
      await assets.dispose();
    },
  };
}
