import { expect, test } from "bun:test";
import { DESKTOP_LOCAL_SHELL } from "../../../protocol/src/local-shell.ts";
import { projectTranscript, readTranscriptText } from "../cold-transcript.ts";

test("冷读恢复本地 Bash 状态和次序，只展示脱敏事实，不读取原生正文或其他分支", () => {
  const shell = { id: "run-context", mode: "context", cwd: "D:/隔离", command: "printf [REDACTED]",
    started: 10, ended: 20, output: "正确的输出", status: "failed", exitCode: 4 } as const;
  const privateShell = { ...shell, id: "run-private", mode: "private", command: "pwd", status: "stopped", exitCode: undefined } as const;
  const raw = [
    { id: "native", parentId: null, type: "message", message: { role: "bashExecution", command: "原始参数", output: "原始值" } },
    { id: "shell", parentId: "native", type: "custom", customType: DESKTOP_LOCAL_SHELL, data: { ...shell, claims: "额外字段" } },
    { id: "message", parentId: "shell", type: "message", message: { role: "user", content: "正常问题" } },
    { id: "private-native", parentId: "message", type: "message", message: { role: "bashExecution", excludeFromContext: true,
      output: "私有原始值" } },
    { id: "private", parentId: "private-native", type: "custom", customType: DESKTOP_LOCAL_SHELL, data: privateShell },
    { id: "running", parentId: "private", type: "custom", customType: DESKTOP_LOCAL_SHELL, data: { ...shell, status: "running" } },
    { id: "sibling", parentId: "shell", activeLeafId: "running", type: "custom", customType: DESKTOP_LOCAL_SHELL,
      data: { ...shell, id: "sibling", output: "旧分支的记录" } },
  ].map(row => JSON.stringify(row)).join("\n");
  const entries = projectTranscript(raw);
  expect(entries.map(entry => entry.role)).toEqual(["localShell", "user", "localShell"]);
  expect(entries[0].localShell).toEqual(shell);
  expect(entries[2].localShell).toEqual(privateShell);
  expect(projectTranscript(raw, 1)[0].localShell?.id).toBe("run-private");
  expect(readTranscriptText(raw)).toBe("正常问题");
  expect(JSON.stringify(entries)).not.toMatch(/原始|额外字段|旧分支/);
});
