/** 上下文视图可包含工具 JSON、嵌套的 JSON 字符串和带签名的资源地址。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { cleanReadText } from "./read-privacy.ts";
import { redactSdkText } from "./session-events.ts";

const redacted = "[REDACTED]";
const privateKey = /(?:authorization|cookie|password|passwd|passphrase|secret(?:key|value)?|apikey|accesskey(?:id)?|privatekey|clientkey|credential(?:s)?|(?:access|refresh|session|auth|bearer|security|id|api)?token|signature|hmac|encrypted\w*|providerpayload|reasoningdetails|redactedthinking)$/i;
const quoted = String.raw`"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"`;

/** 敏感字段有时是对象或数组，必须替换整个值而不是只替换第一个词。 */
function valueEnd(text: string, start: number, tokens: RegExp): number {
  if (text[start] !== "{" && text[start] !== "[") {
    const scalar = new RegExp(`${quoted}|[^,}\\]\\r\\n]+`, "y");
    scalar.lastIndex = start;
    return scalar.exec(text) ? scalar.lastIndex : start;
  }
  tokens.lastIndex = start;
  let depth = 0;
  for (let token = tokens.exec(text); token; token = tokens.exec(text)) {
    if (token[0] === "{" || token[0] === "[") depth++;
    else if ((token[0] === "}" || token[0] === "]") && --depth === 0) return tokens.lastIndex;
  }
  return text.length;
}

/** 识别正文中内嵌的 JSON 键和值，包括经过转义的键和嵌套的 JSON 字符串。 */
function redactJson(text: string, clean: (value: string) => string): string {
  const tokens = new RegExp(`${quoted}|[{}\\[\\]]`, "g");
  const colon = /\s*:\s*/y;
  let result = "", cursor = 0;
  for (let match = tokens.exec(text); match; match = tokens.exec(text)) {
    const raw = match[0];
    if (raw[0] !== '"') continue;
    const escaped = raw.includes("\\");
    const decoded: string = escaped ? JSON.parse(raw) : raw.slice(1, -1);
    colon.lastIndex = tokens.lastIndex;
    if (colon.test(text) && privateKey.test(decoded.replace(/[^a-z\d]/gi, ""))) {
      const start = colon.lastIndex;
      const end = valueEnd(text, start, tokens);
      result += text.slice(cursor, start) + JSON.stringify(redacted);
      cursor = tokens.lastIndex = end;
    } else if (escaped) {
      const safe = redactJson(decoded, clean);
      if (safe === decoded) continue;
      result += text.slice(cursor, match.index) + JSON.stringify(safe);
      cursor = tokens.lastIndex;
    }
  }
  return clean(cursor ? result + text.slice(cursor) : text);
}

/** 先处理完整字符串再截取，避免跨分页边界的凭证逃逸；不解析或打开工具引用。 */
export function redactContextText(text: string, session: AgentSession): string {
  return redactJson(text, value => {
    const safe = value
      .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, redacted)
      .replace(/(^[ \t]*(?:set-cookie|cookie|(?:proxy-)?authorization):)[^\r\n]*/gim, "$1 [REDACTED]")
      .replace(/(\b(?:proxy-)?authorization[ \t]*[:=][ \t]*(?:(?:basic|bearer)[ \t]+)?)[^\s,;'"`]+/gi, "$1[REDACTED]")
      .replace(/(\b(?:[\w.-]+[-_.])?(?:password|passwd|passphrase|secret|(?:api|private|access)[_-]?key|token|signature|credential)\b[ \t]*[=:][ \t]*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;"']+)/gi,
        "$1[REDACTED]");
    return redactSdkText(cleanReadText(safe), session);
  });
}
