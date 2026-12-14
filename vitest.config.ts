import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/**/__tests__/**/*.test.{ts,tsx}",
      "packages/**/*.test.{ts,tsx}",
      "apps/**/__tests__/**/*.test.{ts,tsx}",
      "apps/**/*.test.{ts,tsx}",
      "scripts/__tests__/**/*.test.{ts,tsx}",
    ],
    exclude: ["**/node_modules/**", "**/dist/**", "attachments/**", "runtime/**"],
    environment: "node",
    // 一个测试文件还可能同时启动多个真实 SDK、控制面和 Chromium 进程。
    maxWorkers: Math.min(4, availableParallelism()),
    testTimeout: 30_000,
  },
});
