/** 原生工件保留 SDK 格式与编号，但必须与同一个日志租约绑定。 */
import { join } from "node:path";
import { ArtifactManager, writeArtifact } from "@oh-my-pi/pi-coding-agent/session/artifacts";
import type { ProjectPathMove } from "@oh-my-pi/pi-coding-agent/session/move-control";
import type { ManagedStorageFence } from "./managed-storage-fence.js";

/** 在 SDK 侧车直接访问文件系统前重验所属日志及物理路径。 */
export class ManagedNativeArtifacts extends ArtifactManager {
  constructor(
    private readonly fence: ManagedStorageFence,
    private readonly file: string,
    private readonly root: string,
  ) {
    super(join(root, "local"), root);
  }

  override adoptProjectPaths(_paths: readonly ProjectPathMove[]): void {
    this.fence.refuse("原生工件必须通过实名移动接口迁移");
  }

  override async allocatePath(): Promise<{ id: string; path: string }> {
    this.fence.journal(this.file);
    this.fence.artifactPath(this.root, this.dir, "directory");
    return await super.allocatePath();
  }

  override async save(content: string): Promise<string> {
    const { id, path } = await this.allocatePath();
    this.fence.journal(this.file);
    this.fence.artifactPath(this.root, path, "file");
    await writeArtifact(path, content);
    return id;
  }
}
