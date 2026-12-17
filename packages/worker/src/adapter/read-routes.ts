/** 把 SDK Read 的结构化证据投影为桌面可用的当次事实，不访问源文件。 */
import { parseArchivePathCandidates } from '@oh-my-pi/pi-utils/ar';
import { splitPathAndSel, type ReadToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/read';
import { splitPdfImageReadPath } from '@oh-my-pi/pi-coding-agent/tools/read-pdf';
import { getLanguageFromPath } from '@oh-my-pi/pi-coding-agent/utils/lang-from-path';
import { parseVideoSelector } from '@oh-my-pi/pi-coding-agent/utils/video';
import type { ReadFacts, ReadResult } from '@omp-bot/protocol';
import {
  decodeReadPart, fileRequest, normalizeReadRequest, readAddressParts, readSource, safeReadName, sameReadPath, stripReadAddress,
  unconfirmedReadPath,
} from './read-source';
export { cleanReadText } from './read-privacy';

type Sanitize = (text: string) => string;

const documentExtension = /\.(?:pdf|docx|pptx|xlsx|epub)$/i;
const sqlKey = /^:+([^:]*)(?::|$)/;
const readQuery = /(?:^|&)(?:q|query|raw|compact|offset|limit)(?:[=&]|$)/;
const jsonSelectorKey = /^(?:q|query|raw|compact|offset|limit)$/;
const locatedQuerySources = new Set<string>(['local', 'skill', 'rule', 'memory', 'agent', 'vault', 'attachment', 'omp']);
const sqlStatement = /^\s*(?:select|with|values|explain|pragma)\s+(?!\s*\()/i;

function isInternalJsonQuery(input: string, source: ReadFacts['source']): boolean {
  const queryIndex = input.indexOf('?');
  if (queryIndex === -1 || input.indexOf('#', queryIndex) !== -1) return false;
  const queryString = input.slice(queryIndex + 1);
  if (!readQuery.test(queryString)) return false;
  if (source === 'ssh' || (source === 'git' && /^git:\/\/show\//i.test(input))) {
    return queryString.split('&').every(part => {
      if (!part) return true;
      const eq = part.indexOf('=');
      return jsonSelectorKey.test(eq < 0 ? part : part.slice(0, eq));
    });
  }
  return locatedQuerySources.has(source ?? '');
}

/** 开始帧只有请求；不能从文件后缀或选择器推断实际形态。 */
export function readRequest(path: string | undefined, sanitize: Sanitize): ReadFacts {
  const input = normalizeReadRequest(path ?? '');
  const source = readSource(input);
  const { path: name, sel } = source === 'file' ? unconfirmedReadPath(fileRequest(input)) : readAddressParts(input, source);
  return { source, target: safeReadName(name, sanitize), ...(sel && { selector: sel }) };
}

function applyWebResult(facts: ReadFacts, details: ReadToolDetails, mime: string, hasImage: boolean, hasText: boolean): ReadResult {
  switch (details.method) {
    case 'failed': case 'blocked': case 'internal': return 'notice';
    case 'no-content': return 'none';
    case 'archive': {
      const member = parseArchivePathCandidates(facts.target ?? '').find(candidate => candidate.subPath);
      if (member) {
        facts.target = member.archivePath;
        facts.member = member.subPath;
      }
      return member && mime === 'application/octet-stream' ? 'notice' : member ? 'member' : 'archive';
    }
    case 'sqlite': return 'tables';
    case 'notebook': return 'cells';
    case 'markit': return 'document';
    case 'image-invalid': return 'notice';
    case 'image-too-large': return 'imageInfo';
    case 'binary':
      if (mime.startsWith('image/')) return 'imageInfo';
      if (mime.startsWith('audio/')) return 'audio';
      if (mime.startsWith('video/')) return 'video';
      return 'metadata';
    default:
      if (hasImage) return 'image';
      if (!hasText) return 'none';
      if (mime === 'text/html' || mime === 'application/xhtml+xml') return details.raw ? 'html' : 'page';
      return 'resource';
  }
}

interface LocalRead {
  /** 安全化前并已去除查询串的请求。 */
  bare: string;
  /** 只用于内部辨别请求族，不进入事实或界面。 */
  query: string;
  /** SDK 路径是否证明完整拼写是实际存在的字面文件。 */
  whole: boolean;
  /** SDK 结构化路径证据，展示前仍须与请求核对。 */
  physical?: string;
  /** 核对请求名、SDK 路径以及可选的后缀补全。 */
  matches: (name: string, path?: string) => boolean;
  /** 没有已确认行选择器的请求行。 */
  base: string;
  /** 已确认从文件名剥离的行选择器。 */
  range?: string;
  /** 库、归档或媒体等选择器之前的原始路径。 */
  prefix?: string;
  /** 只能用来判别类型，可能含 SQL 键或符号。 */
  remainder?: string;
  /** SDK 证据指向此归档和成员。 */
  archive?: { /** 归档路径。 */ archivePath: string; /** 成员路径。 */ subPath: string };
}

function selectLocal(input: string, details: ReadToolDetails): LocalRead {
  const requested = fileRequest(input);
  const queryStart = requested.indexOf('?');
  const bare = queryStart < 0 ? requested : requested.slice(0, queryStart);
  const query = queryStart < 0 ? '' : requested.slice(queryStart + 1);
  // SDK 缓存名不能替换请求；路径仍需核对原始拼写或后缀补全。
  const source = details.meta?.source;
  const physical = source?.type === 'path' ? source.value : details.resolvedPath ?? details.displayTarget ?? details.mediaPath;
  const matches = (name: string, path = physical) => sameReadPath(name, path) ||
    !!(details.suffixResolution && sameReadPath(name, details.suffixResolution.from) &&
      sameReadPath(details.suffixResolution.to, path));
  const whole = matches(requested);
  const split = splitPathAndSel(bare);
  // SDK 也允许保留逗号前一个带冒号的真实文件名，只剥离最后一个选择器。
  const unfolded = split.sel && !matches(split.path) ? splitPathAndSel(bare, { foldListColons: false }) : split;
  const range = whole ? { path: bare } : matches(unfolded.path) ? unfolded : { path: bare };
  const base = range.path;
  let boundary: number | undefined;
  if (physical && !whole && !matches(base)) {
    for (let i = base.lastIndexOf(':'); i > 1; i = base.lastIndexOf(':', i - 1)) {
      const candidate = base.slice(0, i);
      if (!matches(candidate) && !matches(candidate, details.resolvedPath)) continue;
      boundary = i;
      break;
    }
  }
  const prefix = boundary === undefined ? undefined : base.slice(0, boundary);
  const remainder = boundary === undefined ? undefined : base.slice(boundary + 1);
  // SDK 的选择器有时在元数据中只留下归档路径，媒体成员则带 :member；两者都比后缀可靠。
  const archive = whole ? undefined : parseArchivePathCandidates(base).find(({ archivePath, subPath }) => {
    if (!subPath) return false;
    const member = splitPathAndSel(subPath).path;
    return matches(archivePath) || matches(archivePath, details.resolvedPath) ||
      matches(`${archivePath}:${splitPdfImageReadPath(member)?.pdfPath ?? member}`);
  });
  return { bare, query, whole, physical, matches, base, range: range.sel, prefix, remainder, archive };
}

function localTarget(facts: ReadFacts, local: LocalRead, details: ReadToolDetails, sanitize: Sanitize) {
  const { base, bare, physical, prefix, archive, matches, whole } = local;
  const media = details.mediaPath;
  let name = archive?.archivePath ?? prefix ?? base;
  if (!archive && media && matches(name, media)) name = media;
  else if (physical && (matches(name) || whole || (name === '.' && details.isDirectory))) name = physical;
  else if (!archive && details.resolvedPath && matches(name, details.resolvedPath)) name = details.resolvedPath;
  else if (archive && physical) {
    name = parseArchivePathCandidates(physical).find(({ archivePath }) => matches(name, archivePath))?.archivePath ?? name;
  }
  // 未确认的 SQL/二进制选择器不能以原命令的形式进入标题。
  else if (!whole && name === bare) name = unconfirmedReadPath(name).path;
  facts.target = safeReadName(name.split('?', 1)[0], sanitize);
  if (local.range) facts.selector = local.range;
  else delete facts.selector;
}

function applyVisualResult(
  facts: ReadFacts, mime: string, hasImage: boolean, hasText: boolean, input: string, local?: LocalRead, resolvedPath?: string,
): ReadResult | undefined {
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) {
    // 视频的数字、时间定位不是源文件行数；没有实际图像时只表明返回了视频信息。
    const selector = parseVideoSelector(local?.remainder ?? local?.range ?? facts.selector);
    delete facts.selector;
    if (selector && hasImage) {
      if (selector.kind === 'frame') facts.frame = selector.frame;
      else facts.timestamp = selector.raw;
      return 'frame';
    }
    return 'video';
  }
  if (!hasImage && !mime.startsWith('image/')) return;
  const candidate = local && splitPdfImageReadPath(local.bare);
  // PDF 截图的 meta.source 可以指向临时图，resolvedPath 才指回原始 PDF。
  const page = candidate && local && (local.matches(candidate.pdfPath) || local.matches(candidate.pdfPath, resolvedPath))
    ? candidate.page : undefined;
  if (hasImage) {
    if (page !== undefined) {
      facts.page = page;
      return 'screenshot';
    }
    return 'image';
  }
  if (hasText) {
    // 图片问答的结果没有 image 块，但 SDK 会提供已解码的 MIME 与已解析路径。
    const at = input.indexOf('?');
    const query = local?.query ?? (at === -1 ? '' : input.slice(at + 1));
    if (/(?:^|&)q=[^&]+/.test(query) && (!local || (!local.whole && (page !== undefined || local.matches(local.base))))) {
      return 'answer';
    }
    return 'imageInfo';
  }
}

function applyLocalResult(
  facts: ReadFacts, local: LocalRead, details: ReadToolDetails, mime: string, hasImage: boolean, hasText: boolean,
  sanitize: Sanitize,
): ReadResult {
  localTarget(facts, local, details, sanitize);
  const { archive, remainder, base, query, whole, matches } = local;
  const shown = details.displayContent;
  const textRows = !!shown && (shown.text !== '' || !!shown.lineNumbers?.some(n => n !== null));
  if (archive) {
    facts.source = 'archive';
    const member = splitPathAndSel(archive.subPath);
    const memberPage = splitPdfImageReadPath(member.path);
    const pdfMember = memberPage && matches(`${archive.archivePath}:${memberPage.pdfPath}`) ? memberPage : undefined;
    if (member.sel) facts.selector = member.sel;
    facts.member = safeReadName(pdfMember?.pdfPath ?? member.path, sanitize);
    if (details.isDirectory) return 'archive';
    if (hasImage && pdfMember) {
      facts.page = pdfMember.page;
      return 'screenshot';
    }
    if (hasImage) return 'image';
    if (query && readQuery.test(query) && matches(`${archive.archivePath}:${member.path}`) && !mime.startsWith('image/')) return 'filter';
    if (textRows) return /\.pdf$/i.test(member.path) ? 'document' : 'member';
    return hasText ? 'notice' : 'none';
  }
  if (details.isDirectory) {
    facts.source = 'directory';
    return 'directory';
  }
  if (facts.selector?.toLowerCase() === 'conflicts' && facts.conflicts !== undefined && !shown) return 'conflicts';
  const visual = applyVisualResult(facts, mime, hasImage, hasText, '', local, details.resolvedPath);
  if (visual) return visual;
  // 本地 SQLite、jq 与反汇编可能共用相同的 path 元数据，只在区分判据确实时细分。
  if (remainder && !shown && details.totalLines === undefined && details.fileSize === undefined &&
      details.meta?.source?.type === 'path' && hasText) {
    const table = sqlKey.exec(`:${remainder}`)?.[1];
    if (table) facts.table = safeReadName(table, sanitize);
    facts.source = 'database';
    return 'query';
  }
  if (!shown && details.meta?.limits?.resultLimit && details.meta.source?.type === 'path' && details.fileSize === undefined) {
    facts.source = 'database';
    return 'tables';
  }
  if (!whole && query && readQuery.test(query) && matches(base) && details.meta?.source?.type === 'path' &&
      details.fileSize === undefined) {
    // 成功返回且已消费 ?q=；要求 SQL 的语句形状与 jq 的 select(...) 明确不同。
    const q = /(?:^|&)q=([^&]*)/.exec(query)?.[1];
    if (q && sqlStatement.test(decodeReadPart(q.replaceAll('+', ' '))) && !shown) {
      facts.source = 'database';
      return 'query';
    }
    return 'filter';
  }
  if (remainder && textRows && details.fileSize === undefined) return /^@[^:]+$/.test(remainder) ? 'metadata' : 'analysis';
  if (textRows && details.fileSize === undefined && documentExtension.test(facts.target ?? '')) return 'document';
  if (textRows && /\.ipynb$/i.test(facts.target ?? '')) {
    if (details.raw) return 'json';
    if (details.fileSize === undefined) return 'cells';
  }
  if (shown && !shown.text && details.fileSize === 0 && !facts.selector && !facts.truncated) return 'empty';
  if (textRows) return facts.truncated ? 'partial' : 'text';
  if (hasText && details.truncation?.truncated) return 'partial';
  if (hasText && (facts.selector || shown) && details.totalLines !== undefined && !details.raw) return 'notice';
  if (hasText && facts.selector && details.resolvedPath && !details.meta?.source) return 'notice';
  if (!hasText && !details.notes?.length) return 'none';
  return details.notes?.length ? 'notice' : 'unknown';
}

/** 结束帧只记录实际返回的形态；没有足够证据时保留中性结果。 */
export function classifyRead(
  path: string | undefined, details: ReadToolDetails | undefined, hasImage: boolean, hasText: boolean, isError: boolean,
  sanitize: Sanitize,
): ReadFacts {
  const facts = readRequest(path, sanitize);
  if (isError) return { ...facts, result: 'error' };
  if (!details) return { ...facts, result: hasImage ? 'image' : hasText ? 'unknown' : 'none' };
  if (details.displayReadTargets?.length) {
    const targets = details.displayReadTargets.map(value => readRequest(value, sanitize).target ?? '[REDACTED]');
    return { source: 'batch', targets, result: 'batch' };
  }
  const input = normalizeReadRequest(path ?? '');
  const provenance = details.meta?.source;
  if (provenance?.type === 'internal') {
    // 保留原逻辑 URL 身份；其真实文件、镜像及转换截图不是目标。
    const identity = facts.source === 'file' ? provenance.value : input;
    facts.source = readSource(identity, true);
    const { path: name, sel } = readAddressParts(identity, facts.source);
    facts.target = safeReadName(name, sanitize);
    facts.selector = sel;
  } else if (details.kind === 'url' || provenance?.type === 'url') {
    facts.source = 'web';
    const request = path ? input : details.url ?? provenance?.value ?? details.finalUrl ?? '';
    // SDK 保留了实际请求的 URL；选段回退为字面 URL 时，不再次剥离其冒号。
    const identity = details.url ? stripReadAddress(details.url) : readAddressParts(request, 'web').path;
    facts.target = safeReadName(identity, sanitize);
    if (details.url && stripReadAddress(request) === identity) delete facts.selector;
  }
  // URL Read 的另一种 SDK details 类型带顶层 truncated。
  if (('truncated' in details && details.truncated === true) || details.truncation?.truncated === true ||
      details.meta?.truncation || details.meta?.limits?.columnTruncated) facts.truncated = true;
  if (details.conflictCount !== undefined) facts.conflicts = details.conflictCount;
  const mime = details.contentType?.split(';', 1)[0].trim().toLowerCase() ?? '';
  if (details.summary) {
    if (facts.source === 'file') localTarget(facts, selectLocal(input, details), details, sanitize);
    const lang = getLanguageFromPath(details.resolvedPath ?? facts.target ?? '');
    return { ...facts, result: lang && lang !== 'markdown' ? 'code' : 'structure',
      elidedSpans: details.summary.elidedSpans, elidedLines: details.summary.elidedLines };
  }
  if (facts.source === 'web') facts.result = applyWebResult(facts, details, mime, hasImage, hasText);
  else if (facts.source === 'file') facts.result = applyLocalResult(facts, selectLocal(input, details), details, mime, hasImage, hasText, sanitize);
  else {
    const visual = applyVisualResult(facts, mime, hasImage, hasText, input);
    const queriedResource = isInternalJsonQuery(input, facts.source) &&
      details.fileSize === undefined && provenance?.type === 'internal';
    if (details.isDirectory) facts.result = 'directory';
    else if (visual) facts.result = visual;
    else if (queriedResource && hasText) facts.result = 'filter';
    else if (details.displayContent && details.fileSize === undefined && documentExtension.test(facts.target ?? '')) facts.result = 'document';
    else if (details.displayContent && /\.ipynb$/i.test(facts.target ?? '')) facts.result = details.raw ? 'json' : 'cells';
    else facts.result = hasText ? 'resource' : details.notes?.length ? 'notice' : 'none';
  }
  return facts;
}
