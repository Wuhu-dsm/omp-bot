/** 对页离线试用：这里的文件、改动和用例均是虚构的 atlas 样例。 */
const cache = `type Value = string | null;
type Read = (key: string) => Promise<Value>;

interface Entry {
  value: Value;
  expiresAt: number;
}

interface CacheOptions {
  ttl: number;
  emptyTtl: number;
  now?: () => number;
}

const defaults: CacheOptions = {
  ttl: 60_000,
  emptyTtl: 4_000,
};

export function createCache(options: Partial<CacheOptions> = {}) {
  const entries = new Map<string, Entry>();
  const { ttl, emptyTtl, now = Date.now } = { ...defaults, ...options };

  function lookup(key: string) {
    const entry = entries.get(key);
    if (!entry) return;
    if (entry.expiresAt <= now()) {
      entries.delete(key);
      return;
    }
    return entry;
  }

  function remember(key: string, value: Value) {
    const duration = value === null ? emptyTtl : ttl;
    entries.set(key, { value, expiresAt: now() + duration });
  }

  async function get(key: string, read: Read): Promise<Value> {
    const cached = lookup(key);
    if (cached) return cached.value;
    const value = await read(key);
    remember(key, value);
    return value;
  }

  function invalidate(key: string) {
    // 只移除已缓存的值；调用方负责协调尚未完成的读取。
    entries.delete(key);
  }

  return { get, invalidate };
}`;

const tests = `import { expect, test } from "bun:test";
import { createCache } from "./cache";

const key = "atlas/projects/design-systems/collection/navigation-and-reference/evidence/snapshots/current.json";

test("并发读取同一个键只请求一次", async () => {
  const cache = createCache();
  let requests = 0;
  let release!: (value: string) => void;
  const response = new Promise<string>((resolve) => {
    release = resolve;
  });
  const read = () => {
    requests += 1;
    return response;
  };

  const first = cache.get(key, read);
  const second = cache.get(key, read);
  release("样例资料");

  expect(await Promise.all([first, second])).toEqual(["样例资料", "样例资料"]);
  expect(requests).toBe(1);
});

test("读取失败后可以重试", async () => {
  const cache = createCache();
  let requests = 0;
  const read = async () => {
    requests += 1;
    if (requests === 1) throw new Error("样例后端暂不可用");
    return "重试成功";
  };

  await expect(cache.get(key, read)).rejects.toThrow("样例后端暂不可用");
  expect(await cache.get(key, read)).toBe("重试成功");
  expect(requests).toBe(2);
});`;

const errors = `type Failure = "missing" | "offline" | "unknown";

const titles: Record<Failure, string> = {
  missing: "找不到这份资料",
  offline: "暂时读不到资料",
  unknown: "未能打开资料",
};

const nextSteps: Record<Failure, string> = {
  missing: "检查路径后再试。",
  offline: "恢复连接后再试。",
  unknown: "重试；仍无法打开时查看详情。",
};

export function describeFailure(failure: Failure) {
  return {
    title: titles[failure],
    nextStep: nextSteps[failure],
  };
}`;

/** 文件树与源码正文使用同一份内存快照。 */
export const sources = {
  "src/cache.ts": cache.split("\n"),
  "src/cache.test.ts": tests.split("\n"),
  "src/errors.ts": errors.split("\n"),
};

// 读取中的 Promise 与已完成缓存分开；失败同样释放占位。
const edits = [
  { at: 22, remove: 0, insert: ["  const inflight = new Map<string, Promise<Value>>();"] },
  { at: 42, remove: 3, insert: [
    "    const active = inflight.get(key);",
    "    if (active) return active;",
    "",
    "    const pending = read(key);",
    "    inflight.set(key, pending);",
    "    try {",
    "      const value = await pending;",
    "      remember(key, value);",
    "      return value;",
    "    } finally {",
    "      inflight.delete(key);",
    "    }",
  ] },
];

/** 直接由样例编辑推导双行号，确保增删数量与展示一致。 */
export const cacheDiff = (() => {
  const rows = [];
  const original = sources["src/cache.ts"];
  let oldLine = 1;
  let newLine = 1;
  let added = 0;
  let removed = 0;
  for (const { at, remove, insert } of edits) {
    while (oldLine < at) rows.push([oldLine, newLine++, original[oldLine++ - 1]]);
    for (let i = 0; i < remove; i++) rows.push([oldLine, null, original[oldLine++ - 1]]);
    for (const line of insert) rows.push([null, newLine++, line]);
    added += insert.length;
    removed += remove;
  }
  while (oldLine <= original.length) rows.push([oldLine, newLine++, original[oldLine++ - 1]]);
  return { rows, added, removed };
})();
