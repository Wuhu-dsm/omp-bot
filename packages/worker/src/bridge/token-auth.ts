import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";

/**
 * 原子读取并销毁宿主生成的一次性认证令牌文件。
 * 读取完成后立即删除原文件，防止同机其他进程复读令牌。
 */
export async function consumeOneTimeToken(tokenFilePath: string): Promise<string> {
  const raw = await fs.readFile(tokenFilePath, "utf-8");
  const token = raw.trim();
  try {
    await fs.rm(tokenFilePath, { force: true });
  } catch {
    // 令牌文件已被清理时忽略删除误差
  }
  if (!token) {
    throw new Error(`认证令牌文件为空：${tokenFilePath}`);
  }
  return token;
}

/**
 * 使用恒定时间比较校验一次性令牌，防止时序侧信道泄露。
 */
export function verifyOneTimeToken(expected: string, actual: string): boolean {
  const expectedBuf = Buffer.from(expected, "utf-8");
  const actualBuf = Buffer.from(actual, "utf-8");
  if (expectedBuf.byteLength !== actualBuf.byteLength) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}
