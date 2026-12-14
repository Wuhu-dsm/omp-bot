/** 管理一次性批准、物理文件互斥、独立文件许可与逐写证据。 */
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import type { ExtensionUIContext } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import {
  type ManagedSession,
  sameTurnImage,
  TURN_IMAGE_MAX_BYTES,
  type TurnOwner,
  type TurnWriteEvidence,
} from "@omp-bot/contracts";
import type { ManagedWriteChannel } from "./channel.js";
import { captureFile, commitFile, type FileBaseline } from "./guarded-file.js";
import { windowsFold } from "./guarded-native.js";
import { fingerprintImage, prepareWriteEvidence } from "./write-evidence.js";
import { lockWriteTarget } from "./write-lock.js";

/** 由 SDK 调用前的原生事件和受管执行器关联，不读取模型参数中的身份。 */
export interface WorkspaceCall {
  /** 真正已投递的用户轮次。 */
  readonly owner: TurnOwner;
  /** 真实主助手或子执行器的工具调用。 */
  readonly callId: string;
  /** 受管主代理或唯一子任务标识。 */
  readonly actor: TurnWriteEvidence["actor"];
  /** 子任务的父工具调用。 */
  readonly parentCallId: string | null;
}

const approvalTimeout = 120_000;

/** 一轮的已确认路径链在最后一个已绑定调用释放后即可回收。 */
export class WorkspaceWrites {
  readonly #latest = new WeakMap<TurnOwner, Map<string, TurnWriteEvidence>>();

  constructor(
    private readonly config: ManagedSession,
    private readonly channel: ManagedWriteChannel,
    private readonly assertLease: () => void,
  ) {}

  /** 所有写入均先询问真实内容，再请求本租约的独立操作许可。 */
  async apply(
    call: WorkspaceCall,
    path: string,
    content: string | null,
    ui: Pick<ExtensionUIContext, "approve"> | undefined,
    assertPolicy: () => void,
    signal?: AbortSignal,
  ) {
    const assertLive = () => {
      this.assertLease();
      signal?.throwIfAborted();
    };
    const assertAuthorized = () => {
      assertLive();
      assertPolicy();
    };
    assertAuthorized();
    if (!ui?.approve) throw new Error("没有可用的人工审批，未修改工作区");
    if (content !== null && Buffer.byteLength(content, "utf8") > TURN_IMAGE_MAX_BYTES) {
      throw new Error("写入内容超过证据镜像上限");
    }
    const initial = captureFile(this.config, path);
    const before = fingerprintImage(initial.bytes);
    const bytes = content === null ? null : Buffer.from(content, "utf8");
    const after = fingerprintImage(bytes);
    if (sameTurnImage(before, after)) return "目标内容没有净变化，未修改工作区";
    const action = after === null ? "删除" : before === null ? "新建" : "覆盖";
    const target = resolve(this.config.cwd, initial.path);
    const headline = `${action}工作区文件：${target}`;
    const scope =
      after === null
        ? `删除此普通文件的全部内容（${before?.bytes ?? 0} 字节）`
        : `将写入 ${after.bytes} 字节：\n${bytes?.toString("utf8")}`;
    const answer = await ui.approve(
      { full: `${headline}\n${scope}`, compact: headline },
      { timeout: approvalTimeout, ...(signal && { signal }) },
    );
    assertAuthorized();
    if (answer !== "once") throw new Error("未获得本次写入批准，未修改工作区");
    const release = await lockWriteTarget(this.config.guiRoot, initial.lockKey, assertLive);
    try {
      return await this.#commit(call, initial, before, after, bytes, assertAuthorized, signal);
    } finally {
      release();
    }
  }

  async #commit(
    call: WorkspaceCall,
    initial: FileBaseline,
    before: TurnWriteEvidence["before"],
    after: TurnWriteEvidence["after"],
    bytes: Uint8Array | null,
    assertLive: () => void,
    signal: AbortSignal | undefined,
  ) {
    assertLive();
    const current = captureFile(this.config, initial.path);
    if (
      current.identity !== initial.identity ||
      current.lockKey !== initial.lockKey ||
      !sameTurnImage(before, fingerprintImage(current.bytes))
    ) {
      throw new Error("批准期间文件基线已改变，未修改工作区");
    }
    const key = windowsFold(initial.path);
    let chain = this.#latest.get(call.owner);
    if (!chain) {
      chain = new Map();
      this.#latest.set(call.owner, chain);
    }
    const previous = chain.get(key);
    if (previous && !sameTurnImage(previous.after, before)) {
      throw new Error("本轮文件证据链已被外部修改打断，未修改工作区");
    }
    const { turnId, userTimestamp } = call.owner;
    const { callId, actor, parentCallId } = call;
    const writeId = randomUUID();
    const evidence: TurnWriteEvidence = {
      sessionId: this.config.sessionId,
      leaseEpoch: this.channel.leaseEpoch,
      writeId,
      turnId,
      userTimestamp,
      callId,
      actor,
      parentCallId,
      path: initial.path,
      pathKey: key,
      before,
      after,
      previousWriteId: previous?.writeId ?? null,
    };
    const seal = prepareWriteEvidence(this.config.artifactDir, evidence, current.bytes, bytes);
    let permitted = false;
    let changed = false;
    let verified = false;
    try {
      try {
        assertLive();
        await this.channel.requestPermit({
          type: "file_intent",
          writeId,
          turnId,
          callId,
          actor,
          path: initial.path,
        });
        permitted = true;
        commitFile(
          this.config,
          current,
          bytes,
          () => {
            assertLive();
            seal.assertIntact();
          },
          () => {
            changed = true;
          },
          () => {
            seal();
            verified = true;
          },
        );
      } finally {
        seal.close();
      }
    } catch (error) {
      if (changed) this.channel.disconnect();
      if (permitted) this.channel.report(writeId, signal?.aborted ? "cancelled" : "failed");
      throw error;
    }
    if (!verified) this.channel.disconnect();
    chain.set(key, evidence);
    this.channel.report(writeId, "completed");
    return `已验证并保存文件改动证据：${initial.path}`;
  }
}
