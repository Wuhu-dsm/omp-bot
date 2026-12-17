/** 校验允许交给系统默认应用打开的外链，拒绝非预期协议、内嵌凭据及沙箱预览帧来源。 */
export function safeExternalUrl(raw: string, referrerUrl?: string): string | undefined {
  if (typeof raw !== 'string' || !raw.trim() || /[\u0000-\u001f\u007f]/.test(raw)) return undefined;
  if (typeof referrerUrl === 'string' && referrerUrl.toLowerCase().startsWith('omp-page://')) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return undefined;
  }
  if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
    if (!parsed.hostname || parsed.username || parsed.password) return undefined;
    return parsed.href;
  }
  if (parsed.protocol === 'mailto:') {
    return parsed.pathname.trim() ? parsed.href : undefined;
  }
  return undefined;
}
