/** 附件授权属于单一窗口、实际项目与原会话；显示字段从不参与授权。 */
import { randomUUID } from 'node:crypto';
import { opendir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { isInputOffset, type ImageAnchor, type InputAttachment, type InputImagePosition, type ProviderScope } from '@omp-bot/protocol';
import type { ComposerAsset, InputFile, PastedData } from '../shared/input';
import { fileKind, imageLimit, imageUrl, mediaLimit, pastedExtension, picture, thumbnailLimit } from './input-files/media';
import { pathInfo, pinPath, sameObject, verifyPath, type PinnedPath } from './input-files/paths';
import { InputStaging } from './input-files/staging';

/** 只有已经通过原有窗口授权核验的图片才可以取得同帧下标。 */
export function resolveImagePositions(
  text: string, assets?: readonly ComposerAsset[], verified?: readonly InputAttachment[], anchors?: readonly ImageAnchor[],
): InputImagePosition[] | undefined {
  if (anchors === undefined) return;
  if (!Array.isArray(anchors) || typeof text !== 'string') throw new Error('待发送的图片位置无效');
  if (!anchors.length) return;
  const images = new Map<string, number>();
  verified?.forEach((item, index) => {
    if (item.kind === 'image' && !images.has(assets![index]!.id)) images.set(assets![index]!.id, index);
  });
  let previous = 0;
  return anchors.map(item => {
    const index = images.get(item?.assetId);
    const offset = item?.offset;
    if (index === undefined || !isInputOffset(text, offset) || offset < previous) {
      throw new Error('图片位置缺少已授权图片或超出正文');
    }
    previous = offset;
    return { index, offset };
  });
}

interface Owner {
  /** 主进程已确认的实际项目（含首发预约目录）。 */ cwd: string;
  /** 持有草稿的原宿主标签。 */ tabId?: string;
  /** 持有草稿的原历史会话。 */ sessionPath?: string;
}

interface Grant {
  /** 选中项及其可见说明。 */ file: InputFile;
  /** 原始文件与父级身份。 */ pin: PinnedPath;
  /** 同一批选择共享的授权归属。 */ owner: Owner;
  /** 上次浏览的直接子项，保留原凭据。 */ children?: Map<string, Grant>;
  /** 合并同一目录的并发浏览。 */ listing?: Promise<InputFile[]>;
  /** 已经是窗口私有文件，不再重复拷贝。 */ staged?: boolean;
  /** 原件快照供排队、重试和原生会话保存。 */ snapshot?: Promise<string>;
}

interface Options {
  /** 窗口私有附件目录的可信上级。 */ temporaryRoot?: string;
  /** 对可信的小图生成有限尺寸预览。 */ thumbnail?: (bytes: Buffer) => string | undefined;
}

type FileAttachment = Exclude<InputAttachment, { kind: 'paste' }>;

const denied = () => new Error('无权访问此附件，请在当前会话重新选择');

function describe(pin: PinnedPath): InputFile {
  return {
    id: randomUUID(), name: basename(pin.path), displayPath: pin.path,
    kind: pin.info.isDirectory() ? 'folder' : fileKind(pin.path),
    ...pin.info.isFile() && { size: Number(pin.info.size) },
  };
}

function allows(owner: Owner, request: Owner, sending: boolean) {
  if (owner.cwd !== request.cwd) return false;
  if (owner.tabId || owner.sessionPath) {
    return (!owner.tabId || owner.tabId === request.tabId)
      && (!owner.sessionPath || owner.sessionPath === request.sessionPath);
  }
  return sending || (!request.tabId && !request.sessionPath);
}

/** 仅原生选取、真实拖放及可信剪贴板地址进入文件授权表。 */
export class InputAssets {
  private readonly grants = new Map<string, Grant>();
  private staging: InputStaging;
  private closed = false;

  constructor(private readonly workspace: (scope: ProviderScope) => Promise<string>, private readonly options: Options = {}) {
    this.staging = new InputStaging(options.temporaryRoot);
  }

  private async owner(scope: ProviderScope): Promise<Owner> {
    if (this.closed) throw denied();
    if (typeof scope?.cwd !== 'string' || (scope.tabId !== undefined && !scope.tabId)
      || (scope.sessionPath !== undefined && !scope.sessionPath)) throw new Error('附件会话无效');
    const cwd = await this.workspace(scope);
    if (this.closed) throw denied();
    return { cwd, tabId: scope.tabId, sessionPath: scope.sessionPath };
  }

  private grant(owner: Owner, id: string, sending = false) {
    const grant = this.grants.get(id);
    if (!grant || !allows(grant.owner, owner, sending)) throw denied();
    return grant;
  }

  /** 验证整个首发清单后才更换归属。同批未选的项目保留原权限，已交付的权限不能重绑。 */
  moveDraft(source: string, target: string, ids: readonly string[]) {
    const owner = { cwd: source };
    const selected = ids.map(id => this.grant(owner, id));
    for (const grant of selected) {
      grant.owner = { cwd: target };
      grant.children = undefined;
    }
  }

  /** 等待真实选择器前锁定目标项目，关闭对话框不会改变任何授权。 */
  async pick(scope: ProviderScope, choose: () => Promise<readonly string[]>): Promise<InputFile[]> {
    const owner = await this.owner(scope);
    return this.adoptPaths(owner, await choose());
  }

  /** 预加载真实拖放或剪贴板桥提供的路径；不对渲染器开放路径地址。 */
  async adopt(scope: ProviderScope, paths: readonly string[]): Promise<InputFile[]> {
    return this.adoptPaths(await this.owner(scope), paths);
  }

  private async adoptPaths(owner: Owner, paths: readonly string[]): Promise<InputFile[]> {
    if (paths.length > 64) throw new Error('一次最多添加 64 个附件');
    const grants: Grant[] = [];
    for (const path of new Set(paths)) {
      const pin = await pinPath(path);
      const file = describe(pin);
      this.checkSize(file);
      if (file.kind === 'image') {
        const small = pin.info.size <= BigInt(thumbnailLimit);
        const bytes = await picture(pin, !small);
        if (small) file.thumbnail = this.options.thumbnail?.(bytes);
      }
      grants.push({ owner, pin, file });
    }
    return this.publish(grants);
  }

  /** 系统粘贴给出的原始内容原样暂存，输入名称永远不用于拼接写入路径。 */
  async stage(scope: ProviderScope, entries: NonNullable<PastedData['files']>): Promise<InputFile[]> {
    const owner = await this.owner(scope);
    if (entries.length > 64) throw new Error('一次最多粘贴 64 个附件');
    let total = 0;
    const prepared = entries.map(({ name, mime, bytes }) => {
      if (typeof name !== 'string' || typeof mime !== 'string' || !(bytes instanceof Uint8Array) || !bytes.byteLength) {
        throw new Error('粘贴的附件无效或没有内容');
      }
      total += bytes.byteLength;
      if (total > mediaLimit) throw new Error('粘贴附件总大小不能超过 256 MiB');
      const safeName = basename(name.replaceAll('\\', '/')).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255) || '粘贴附件';
      const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const extension = pastedExtension(safeName, mime.toLowerCase(), data);
      const file: InputFile = { id: randomUUID(), name: safeName, kind: fileKind(`附件${extension}`), size: data.length };
      this.checkSize(file);
      if (file.kind === 'image' && data.length <= thumbnailLimit) file.thumbnail = this.options.thumbnail?.(data);
      return { extension, file, data };
    });
    const grants: Grant[] = [];
    for (const { extension, file, data } of prepared) {
      const pin = await pinPath(await this.staging.add(extension, data));
      grants.push({ owner, pin, file, staged: true });
    }
    return this.publish(grants);
  }

  private checkSize(file: InputFile) {
    if (file.kind === 'file' || file.kind === 'folder') return;
    if (!file.size) throw new Error('不能添加空的媒体文件');
    if (file.kind === 'image' && file.size > imageLimit) throw new Error('图片过大，不能超过 20 MiB');
    if (file.size > mediaLimit) throw new Error('媒体文件过大，不能超过 256 MiB');
  }

  private publish(grants: Grant[]) {
    if (this.closed) throw denied();
    for (const grant of grants) this.grants.set(grant.file.id, grant);
    return grants.map(({ file }) => ({ ...file }));
  }

  /** 只列出已选目录的直接可选项，不自动沿链接打开或递归添加。 */
  async children(scope: ProviderScope, id: string): Promise<InputFile[]> {
    const owner = await this.owner(scope);
    const grant = this.grant(owner, id);
    if (grant.file.kind !== 'folder') throw new Error('所选附件不是目录');
    grant.listing ??= this.listDirectory(grant).finally(() => { grant.listing = undefined; });
    const files = await grant.listing;
    this.grant(owner, id);
    return files;
  }

  private async listDirectory(grant: Grant): Promise<InputFile[]> {
    await verifyPath(grant.pin);
    const dir = await opendir(grant.pin.path).catch(() => { throw new Error('无法打开所选目录'); });
    const children = new Map<string, Grant>();
    let count = 0;
    for await (const item of dir) {
      if (++count > 2_000) throw new Error('目录项过多，请直接选择需要的文件或子目录');
      if (!item.isFile() && !item.isDirectory()) continue;
      const path = join(grant.pin.path, item.name);
      const info = await pathInfo(path);
      if (!info.isFile() && !info.isDirectory()) continue;
      const pin: PinnedPath = { path, info, parent: grant.pin };
      const previous = grant.children?.get(item.name);
      children.set(item.name, previous && sameObject(previous.pin.info, info)
        ? previous : { pin, owner: grant.owner, file: describe(pin) });
    }
    await verifyPath(grant.pin);
    if (this.closed) throw denied();
    grant.children = children;
    for (const child of children.values()) this.grants.set(child.file.id, child);
    return [...children.values()].map(({ file }) => ({ ...file })).sort((left, right) =>
      Number(right.kind === 'folder') - Number(left.kind === 'folder') || left.name.localeCompare(right.name, 'zh-CN'));
  }

  /** 复制只校验原件；图片在打开的原句柄上读取，不接触任意本机地址。 */
  async read(scope: ProviderScope, id: string): Promise<{ /** 已授权原件。 */ attachment: FileAttachment; /** 栅格图片原始字节。 */ bytes?: Buffer }> {
    const owner = await this.owner(scope);
    const grant = this.grant(owner, id);
    let bytes: Buffer | undefined;
    if (grant.file.kind === 'image') bytes = await picture(grant.pin);
    else await verifyPath(grant.pin);
    this.grant(owner, id);
    return { attachment: this.attachment(grant), bytes };
  }

  /** 放大时按需读取安全栅格地址，不复用过期缩略图替代复核。 */
  async image(scope: ProviderScope, id: string): Promise<string> {
    const { bytes } = await this.read(scope, id);
    if (!bytes) throw new Error('只有图片附件可以预览');
    return imageUrl(bytes);
  }

  /** 先复核全部选项，再将欢迎页的授权绑定到实际首发会话。 */
  async resolve(scope: ProviderScope, assets: ComposerAsset[]): Promise<InputAttachment[]> {
    const owner = await this.owner(scope);
    if (!Array.isArray(assets)) throw new Error('待发送附件无效');
    const resolved: InputAttachment[] = [];
    const selected = new Set<Grant>();
    const owners = new Set<Owner>();
    let mediaBytes = 0;
    for (const asset of assets) {
      if (typeof asset?.id !== 'string') throw new Error('待发送附件无效');
      if (asset.kind === 'paste') {
        if (typeof asset.text !== 'string' || !['inline', 'xml', 'file'].includes(asset.mode)) throw new Error('粘贴内容无效');
        resolved.push({ kind: 'paste', text: asset.text, mode: asset.mode });
        continue;
      }
      const grant = this.grant(owner, asset.id, true);
      this.checkSize(grant.file);
      const attachment = this.attachment(grant);
      if (attachment.kind !== 'file' && attachment.kind !== 'folder') {
        mediaBytes += grant.file.size!;
        if (mediaBytes > mediaLimit) throw new Error('待发送的媒体总大小不能超过 256 MiB');
      }
      if (attachment.kind !== 'file' && attachment.kind !== 'folder' && !grant.staged) {
        if (attachment.kind === 'image' && !grant.snapshot) await picture(grant.pin, true);
        grant.snapshot ??= this.staging.snapshot(grant.pin).catch(error => {
          grant.snapshot = undefined;
          throw error;
        });
        attachment.path = await grant.snapshot;
      }
      resolved.push(attachment);
      selected.add(grant);
      owners.add(grant.owner);
    }
    // 快照可能耗时；所有源路径在真正交付这一批时都需要仍然有效。
    await Promise.all([...selected].map(grant => verifyPath(grant.pin)));
    if (this.closed) throw denied();
    // 并发首发期间可能由另一会话先取得本批授权，在交付前再次检查。
    if ([...owners].some(entry => !allows(entry, owner, true))) throw denied();
    for (const entry of owners) {
      entry.tabId ??= owner.tabId;
      entry.sessionPath ??= owner.sessionPath;
    }
    return resolved;
  }

  private attachment({ file, pin }: Grant): FileAttachment {
    return { kind: file.kind, name: file.name, path: pin.path };
  }

  /** Worker 已成功接收并落盘后，释放本次发送生成的磁盘媒体快照，保留原授权句柄以备重用。 */
  async releaseSnapshots(ids: readonly string[]): Promise<void> {
    const tasks: Promise<void>[] = [];
    for (const id of ids) {
      const grant = this.grants.get(id);
      if (!grant || grant.staged || !grant.snapshot) continue;
      const pending = grant.snapshot;
      grant.snapshot = undefined;
      const staging = this.staging;
      tasks.push(pending.then(path => staging.remove(path), () => undefined));
    }
    await Promise.allSettled(tasks);
  }

  /** 页面重载时清空旧页面授权并回收对应暂存目录，随后重建新暂存区。 */
  reset(): void {
    if (this.closed) return;
    this.grants.clear();
    const previous = this.staging;
    this.staging = new InputStaging(this.options.temporaryRoot);
    void previous.dispose();
  }

  /** 关闭窗口时取消全部授权。 */
  async dispose(): Promise<void> {
    this.closed = true;
    this.grants.clear();
    await this.staging.dispose();
  }
}
