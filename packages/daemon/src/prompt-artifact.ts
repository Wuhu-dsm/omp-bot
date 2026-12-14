/** 界面帧合法不保证加上完整操作身份后仍能通过下行预算。 */
import { createHash, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ArtifactRef, SessionCommand } from "@omp-bot/contracts";

/** 只外置当前会话的提示正文，绝不把客户端字段解释为磁盘路径。 */
export function spillPrompt(command: SessionCommand, dir: string): SessionCommand {
  if (command.type === "abort" || !command.text || command.payloadRef)
    throw new Error("下行命令超出预算");
  const data = Buffer.from(command.text);
  const artifactId = randomUUID();
  const payloadRef: ArtifactRef = {
    artifactId,
    channel: "message_payload",
    byteLength: data.length,
    sha256: createHash("sha256").update(data).digest("hex"),
    previewText: "",
    truncated: true,
  };
  writeFileSync(join(dir, `${payloadRef.channel}-${artifactId}`), data, {
    flag: "wx",
    mode: 0o600,
  });
  return { ...command, text: "", payloadRef };
}
