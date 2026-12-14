import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "vitest";
import { createSandbox, managedBun } from "./managed-bun.js";

const probe = join(import.meta.dirname, "model-restore-ambiguity.bun.ts");

function runPhase(
  sandbox: ReturnType<typeof createSandbox>,
  phase: string,
  modelsYaml?: string,
): void {
  if (modelsYaml !== undefined) {
    const agentDir = join(sandbox.cwd, ".omp", "agent");
    mkdirSync(agentDir, { recursive: true });
    writeFileSync(join(agentDir, "models.yml"), modelsYaml);
  }
  execFileSync(managedBun(), [...sandbox.args, probe, phase], {
    cwd: sandbox.cwd,
    env: sandbox.env,
    timeout: 20_000,
    stdio: "pipe",
  });
}

const gatewayBaseOnly = `providers:
  gateway:
    api: openai-completions
    apiKey: offline-fixture-no-network
    baseUrl: https://openrouter.ai/api/v1
    models:
      - id: plain
`;

const gatewayBaseDeletedKeepAggregatorUrl = `providers:
  gateway:
    api: openai-completions
    apiKey: offline-fixture-no-network
    baseUrl: https://openrouter.ai/api/v1
    models:
      - id: plain@direct
        baseUrl: https://direct.invalid/v1
`;

const gatewayBaseDeletedDirectProviderUrl = `providers:
  gateway:
    api: openai-completions
    apiKey: offline-fixture-no-network
    baseUrl: https://direct.invalid/v1
    models:
      - id: plain@direct
        baseUrl: https://direct.invalid/v1
`;

const gatewayBaseAndShadowingLiteral = `providers:
  gateway:
    api: openai-completions
    apiKey: offline-fixture-no-network
    baseUrl: https://openrouter.ai/api/v1
    models:
      - id: plain
      - id: plain@direct
        baseUrl: https://direct.invalid/v1
`;

const gatewayBaseAndCaseShadowingLiteral = `providers:
  gateway:
    api: openai-completions
    apiKey: offline-fixture-no-network
    baseUrl: https://openrouter.ai/api/v1
    models:
      - id: plain
      - id: plain@DIRECT
        baseUrl: https://direct.invalid/v1
`;

const invalidCompatPinCatalog = `providers:
  gateway:
    api: openai-completions
    apiKey: offline-fixture-no-network
    baseUrl: https://openrouter.ai/api/v1
    models:
      - id: plain
        compat:
          openRouterRouting:
            only: ["direct:v1"]
  fixture:
    api: openai-completions
    apiKey: offline-fixture-no-network
    baseUrl: https://fixture.invalid/v1
    models:
      - id: plain
`;

const ordinaryFixtureCatalog = `providers:
  fixture:
    api: openai-completions
    apiKey: offline-fixture-no-network
    baseUrl: https://fixture.invalid/v1
    models:
      - id: plain
      - id: plain@local
      - id: plain@2025.01
`;

const nestedUnroutedCatalog = `providers:
  fixture:
    api: openai-completions
    apiKey: offline-fixture-no-network
    baseUrl: https://fixture.invalid/v1
    models:
      - id: x:low
        thinking:
          mode: effort
          efforts: [low, medium, high, max]
      - id: x:low:high
      - id: x:low:max
      - id: x:low:auto
`;

const nestedOnlyBaseX = `providers:
  fixture:
    api: openai-completions
    apiKey: offline-fixture-no-network
    baseUrl: https://fixture.invalid/v1
    models:
      - id: x
`;

const nestedOnlyXLow = `providers:
  fixture:
    api: openai-completions
    apiKey: offline-fixture-no-network
    baseUrl: https://fixture.invalid/v1
    models:
      - id: x:low
        thinking:
          mode: effort
          efforts: [low, medium, high, max]
`;

const nestedRoutedCatalog = `providers:
  gateway:
    api: openai-completions
    apiKey: offline-fixture-no-network
    baseUrl: https://openrouter.ai/api/v1
    models:
      - id: x:low
        thinking:
          mode: effort
          efforts: [low, medium, high, max]
      - id: x:low:high
      - id: x:low:max
      - id: x:low:auto
`;

describe("Issue #2 与 Issue #3 · 真实受管 SDK 冷恢复歧义裁决", () => {
  test.each([
    ["删除基础行且字面行覆盖为直连地址", gatewayBaseDeletedKeepAggregatorUrl],
    ["删除基础行且整组供应商地址改走直连", gatewayBaseDeletedDirectProviderUrl],
    ["基础行仍在但新增覆盖地址的同名字面行", gatewayBaseAndShadowingLiteral],
    ["基础行仍在但新增大小写变体同名字面行", gatewayBaseAndCaseShadowingLiteral],
  ])("Issue #2 双进程改换目录后拒绝恢复：%s", (_label, mutatedCatalog) => {
    const sandbox = createSandbox();
    try {
      runPhase(sandbox, "create-gateway-routed", gatewayBaseOnly);
      runPhase(sandbox, "resume-expect-reject", mutatedCatalog);
    } finally {
      sandbox.cleanup();
    }
  });

  test("Issue #2 正常固定路由跨进程恢复并核对主子任务授权及上游路由", () => {
    const sandbox = createSandbox();
    try {
      runPhase(sandbox, "create-gateway-routed", gatewayBaseOnly);
      runPhase(sandbox, "resume-routed-child");
    } finally {
      sandbox.cleanup();
    }
  });

  test("Issue #2 非聚合器普通字面 @ ID 凭结构化账本跨进程恢复，无证明时拒绝", () => {
    const sandbox = createSandbox();
    try {
      runPhase(sandbox, "create-fixture-literal", ordinaryFixtureCatalog);
      runPhase(sandbox, "resume-ordinary-literal");
    } finally {
      sandbox.cleanup();
    }
  });

  test("Issue #3 无账本嵌套等级后缀拒绝，有精确账本按字面或单层剥离恢复（含 :low/:max/:auto 与首次就绪前退出）", () => {
    const sandbox = createSandbox();
    try {
      runPhase(sandbox, "nested-unrouted", nestedUnroutedCatalog);
    } finally {
      sandbox.cleanup();
    }
  });

  test("Issue #3 仅存在基础 x 时绝不递归剥离 x:low:high", () => {
    const sandbox = createSandbox();
    try {
      runPhase(sandbox, "nested-no-recursive", nestedOnlyBaseX);
    } finally {
      sandbox.cleanup();
    }
  });

  test("Issue #3 唯一解释的嵌套后缀旧会话可连续冷恢复", () => {
    const sandbox = createSandbox();
    try {
      runPhase(sandbox, "nested-single-legacy", nestedOnlyXLow);
    } finally {
      sandbox.cleanup();
    }
  });

  test("Issue #3 带固定上游路由的嵌套等级后缀同样拒绝无账本双解并支持精确恢复", () => {
    const sandbox = createSandbox();
    try {
      runPhase(sandbox, "nested-routed", nestedRoutedCatalog);
    } finally {
      sandbox.cleanup();
    }
  });

  test("契约守卫：非法上游路由字符在落盘前拒绝，且空临时模型变更不绕过账本恢复", () => {
    const sandbox = createSandbox();
    try {
      runPhase(sandbox, "edge-guards", invalidCompatPinCatalog);
    } finally {
      sandbox.cleanup();
    }
  });
});
