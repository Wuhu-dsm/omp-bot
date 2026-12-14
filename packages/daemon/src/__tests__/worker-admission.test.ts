import { expect, it } from "vitest";
import { hasWorkerHeadroom, idleExpired, readWorkerHeadroom } from "../worker-admission.js";

it("Windows 独立核对物理内存和提交余量，两者都不能缺失", () => {
  const exact = { availablePhysical: 536_870_912, availableCommit: 1_342_177_280 };
  expect(hasWorkerHeadroom(exact, true)).toBe(true);
  expect(hasWorkerHeadroom(exact, true, 1)).toBe(false);
  const two = { availablePhysical: 1024 * 1024 ** 2, availableCommit: 2560 * 1024 ** 2 };
  expect(hasWorkerHeadroom(two, true, 1)).toBe(true);
  expect(hasWorkerHeadroom({ ...two, availablePhysical: two.availablePhysical - 1 }, true, 1)).toBe(
    false,
  );
  expect(hasWorkerHeadroom({ ...two, availableCommit: two.availableCommit - 1 }, true, 1)).toBe(
    false,
  );
  expect(hasWorkerHeadroom({ ...exact, availablePhysical: 536_870_911 }, true)).toBe(false);
  expect(hasWorkerHeadroom({ ...exact, availableCommit: 1_342_177_279 }, true)).toBe(false);
  expect(hasWorkerHeadroom({ ...exact, availableCommit: undefined }, true)).toBe(false);
  expect(hasWorkerHeadroom({ ...exact, availableCommit: Number.POSITIVE_INFINITY }, true)).toBe(
    false,
  );
  expect(hasWorkerHeadroom({ ...exact, availableCommit: undefined }, false)).toBe(true);
  expect(hasWorkerHeadroom(undefined, true)).toBe(false);
});

it("本机监测返回字节余量；Windows 有独立的提交字节指标", () => {
  const memory = readWorkerHeadroom();
  expect(memory?.availablePhysical).toBeGreaterThan(0);
  if (process.platform === "win32") expect(memory?.availableCommit).toBeGreaterThanOrEqual(0);
});

it("最后一个闲置热槽在单调时间走满 30 秒时可回收", () => {
  expect(idleExpired(1450, 31_449)).toBe(false);
  expect(idleExpired(1450, 31_450)).toBe(true);
});
