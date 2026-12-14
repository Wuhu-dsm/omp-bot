import { type BigIntStats, lstatSync } from "node:fs";
import { readNativeSession } from "./store-jsonl.js";
import {
  incompatibleSession,
  type NativeSchedules,
  type NativeSessionIdentity,
} from "./store-native-types.js";

const fileLimit = 8;
const maxPromptCodeUnits = 128 * 1024;

type CachedSnapshot = {
  sessionId: string;
  cwd: string;
  stat: BigIntStats;
  schedules: NativeSchedules;
};

/** 同一轮重扫、到期查询和意图提交复用未变动的原生快照，不缓存历史正文。 */
export class NativeScheduleCache {
  readonly #recent = new Map<string, CachedSnapshot>();

  /** 原生文件变动或身份不匹配时重新严格读取；旧文件元数据不再能命中。 */
  read(file: string, identity: NativeSessionIdentity): NativeSchedules {
    const stat = lstatSync(file, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n) throw incompatibleSession();
    const cached = this.#recent.get(file);
    this.#recent.delete(file);
    if (
      cached?.sessionId === identity.sessionId &&
      cached.cwd === identity.cwd &&
      cached.stat.dev === stat.dev &&
      cached.stat.ino === stat.ino &&
      cached.stat.size === stat.size &&
      cached.stat.mtimeNs === stat.mtimeNs &&
      cached.stat.ctimeNs === stat.ctimeNs
    ) {
      this.#recent.set(file, cached);
      return cached.schedules;
    }
    const { schedules } = readNativeSession(file, identity, false);
    let total = schedules.prompts.size * 80;
    for (const prompt of schedules.prompts.values()) {
      total += prompt.text.length;
      if (total > maxPromptCodeUnits) return schedules;
    }
    if (this.#recent.size >= fileLimit) {
      const oldest = this.#recent.keys().next().value;
      if (oldest !== undefined) this.#recent.delete(oldest);
    }
    this.#recent.set(file, { stat, sessionId: identity.sessionId, cwd: identity.cwd, schedules });
    return schedules;
  }
}
