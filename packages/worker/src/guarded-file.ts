/** 受管写入的物理边界：以许可前镜像锚定项目，事务期间从同一文件柄复核并落笔。 */
import type { ManagedSession } from "@omp-bot/contracts";
import {
  markFileDeleted,
  matchesFileImage,
  readFileImage,
  writeFileImage,
} from "./guarded-bytes.js";
import {
  beginFileTransaction,
  closeHandle,
  commitFileTransaction,
  type FileState,
  fileAccess,
  inspectHandle,
  type NativeHandle,
  openChild,
  openTransactedLeaf,
  windowsFold,
} from "./guarded-native.js";
import { childName, type PinnedTarget, withPinnedTarget } from "./guarded-path.js";

/** 许可申请看到的目标、字节及稳定锁键。不允许从调用方输入重建文件物理身份。 */
export interface FileBaseline {
  /** 实际项目相对路径，使用正斜杠；已存在的组件采用真实拼写。 */
  readonly path: string;
  /** 原始字节；请求时缺失则为 null。 */
  readonly bytes: Uint8Array | null;
  /** 卷、父链、叶及文件版本的合并承诺；缺失叶仍锚定整个父链。 */
  readonly identity: string;
  /** 跨会话的物理父目录和大小写折叠叶名；不因新建、修改或删除而变化。 */
  readonly lockKey: string;
}

function baseline(
  target: PinnedTarget,
  name: string,
  state?: FileState,
  bytes: Uint8Array | null = null,
): FileBaseline {
  const volume = target.volume;
  return {
    path: `${target.prefix}${name}`,
    bytes,
    identity: `${volume}:${target.identity}:${state ? `${state.id}:${state.version}` : "缺失"}`,
    lockKey: `${volume}:${target.parent.id}:${windowsFold(name)}`,
  };
}

/** 预检读不写项目；返回退出保护区前已核验的真实文件或已验证的缺失状态。 */
export function captureFile(session: ManagedSession, path: string): FileBaseline {
  return withPinnedTarget(session, path, (target) => {
    const opened = openChild(target.parent.handle, target.leaf, fileAccess.read, false);
    if (opened === null) {
      target.assertPinned();
      return baseline(target, target.leaf);
    }
    try {
      const state = inspectHandle(opened, false);
      const name = childName(target.parent.path, target.leaf, opened);
      const bytes = readFileImage(opened, state.size);
      const confirmed = inspectHandle(opened, false);
      if (
        confirmed.id !== state.id ||
        confirmed.version !== state.version ||
        confirmed.size !== state.size
      ) {
        throw new Error("前像读取期间文件发生变更");
      }
      target.assertPinned();
      return baseline(target, name, state, bytes);
    } finally {
      closeHandle(opened);
    }
  });
}

function assertBaseline(expected: FileBaseline, current: FileBaseline): void {
  if (
    current.path !== expected.path ||
    current.identity !== expected.identity ||
    current.lockKey !== expected.lockKey
  ) {
    throw new Error("许可等待期间文件或物理父目录发生变更");
  }
}

function afterCommit(target: PinnedTarget, written?: FileState): void {
  target.assertPinned();
  // 事务结束后只从同一父柄查名称是否仍指向已验证对象；数据始终在原事务叶柄上读写。
  const found = openChild(target.parent.handle, target.leaf, 0, false);
  if (found === null) {
    if (written) throw new Error("已提交的文件已从原位置消失");
    return;
  }
  try {
    if (!written) throw new Error("无法证明目标文件已实际消失");
    const actual = inspectHandle(found, false);
    childName(target.parent.path, target.leaf, found);
    if (actual.id !== written.id || actual.size !== written.size) {
      throw new Error("提交后的文件名称未指向已验证的物理文件");
    }
  } finally {
    closeHandle(found);
  }
}

interface CommitCallbacks {
  /** 最后核验许可、租约与取消状态。 */
  readonly assertLive: () => void;
  /** 实际变更开始后，执行层不得再将异常当作可重试的普通失败。 */
  readonly onChanged: () => void;
  /** 核验后像后、释放保护前同步保存证据。 */
  readonly onVerified?: (() => void) | undefined;
}

function commitPinned(
  target: PinnedTarget,
  before: FileBaseline,
  after: Uint8Array | null,
  callbacks: CommitCallbacks,
): void {
  if (before.bytes === null && after === null) throw new Error("不能删除不存在的文件");
  const { parent, leaf } = target;
  const transaction = beginFileTransaction();
  let handle: NativeHandle | null = null;
  try {
    handle = openTransactedLeaf(
      transaction,
      parent.handle,
      leaf,
      after === null ? fileAccess.delete : fileAccess.write,
      false,
    );
    let state: FileState;
    if (handle === null) {
      assertBaseline(before, baseline(target, leaf));
      target.assertPinned();
      callbacks.assertLive();
      // CREATE_NEW 的 NT 等价物 FILE_CREATE；并发出现的名字绝不能被覆盖。
      handle = openTransactedLeaf(transaction, parent.handle, leaf, fileAccess.write, true);
      if (handle === null) throw new Error("无法建立新文件的独占句柄");
      callbacks.onChanged();
      state = inspectHandle(handle, false);
    } else {
      state = inspectHandle(handle, false);
      const name = childName(parent.path, leaf, handle);
      assertBaseline(before, baseline(target, name, state));
      if (state.readonly) throw new Error("无法修改或删除只读文件");
      if (before.bytes === null || !matchesFileImage(handle, state.size, before.bytes)) {
        throw new Error("许可等待期间文件原始字节发生变更");
      }
      target.assertPinned();
      callbacks.assertLive();
      callbacks.onChanged();
    }
    let written: FileState | undefined;
    if (after === null) {
      markFileDeleted(handle);
      const deleting = handle;
      handle = null;
      closeHandle(deleting);
    } else {
      writeFileImage(handle, state.size, after);
      written = inspectHandle(handle, false);
      childName(parent.path, leaf, handle);
      if (state.id !== written.id || !matchesFileImage(handle, written.size, after)) {
        throw new Error("同一文件句柄的后像核验失败");
      }
    }
    target.assertPinned();
    callbacks.assertLive();
    commitFileTransaction(transaction);
    afterCommit(target, written);
    callbacks.onVerified?.();
  } finally {
    try {
      if (handle !== null) closeHandle(handle);
    } finally {
      closeHandle(transaction);
    }
  }
}

/** 校验已落盘前像并执行一次批准的写入；成功仅表示后像（含缺失）已真实核验。 */
export function commitFile(
  session: ManagedSession,
  before: FileBaseline,
  after: Uint8Array | null,
  assertLive: () => void,
  onChanged: () => void,
  onVerified?: () => void,
): void {
  // 单靠共享模式挡不住 NTFS 的元数据句柄创建外部硬链接；修改/删/建须在 TxF 中锁定叶。
  withPinnedTarget(session, before.path, (target) => {
    commitPinned(target, before, after, { assertLive, onChanged, onVerified });
  });
}
