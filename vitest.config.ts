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
    testTimeout: 30_000,
  },
});
