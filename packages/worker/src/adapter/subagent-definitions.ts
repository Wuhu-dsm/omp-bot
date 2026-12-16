/** 在宿主选定的原生目录中校验和修改子代理定义，不读写设置覆盖。 */
import { getBundledAgent, parseAgent } from "@oh-my-pi/pi-coding-agent/task/agents";
import type { AgentDefinition } from "@oh-my-pi/pi-coding-agent/task/types";
import { parseFrontmatter } from "@oh-my-pi/pi-utils";
import { getProjectAgentDir } from "@oh-my-pi/pi-utils/dirs";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import {
  closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync,
  realpathSync, renameSync, unlinkSync, type BigIntStats,
} from "node:fs";
import { open, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isAlias, isMap, isScalar, parseDocument } from "yaml";

type Scope = "project" | "user";

interface DiscoveredAgent {
  /** SDK 发现的有效标识，不要求与文件名相同。 */
  name: string;
  /** SDK 标记的来源；插件也可能标为项目或全局。 */
  source: string;
  /** SDK 发现的原始定义路径，不从页面获取。 */
  filePath?: string;
  /** SDK 发现时读取的用途，用于避免显示旧值却发出新版本。 */
  description?: string;
  /** SDK 发现时读取的提示词。 */
  systemPrompt?: string;
}

interface DefinitionDescription {
  /** 与原文件、有效标识及来源绑定的不透明版本。 */
  revision: string;
  /** 删除确认或详情展示的原生路径。 */
  path: string;
  /** 删除后可能重新生效的同名全局或内置定义。 */
  fallback?: "user" | "bundled";
}

interface DefinitionChange {
  /** 要执行的文件操作。 */
  type: "edit" | "delete";
  /** 用户明确选中的定义标识。 */
  name: string;
  /** 用户明确选中的来源层。 */
  scope: Scope;
  /** 页面打开定义时取得的版本。 */
  revision: string;
  /** 编辑后的适用场景。 */
  whenToUse?: string;
  /** 编辑后的系统提示词。 */
  systemPrompt?: string;
}

/** 可安全展示给用户的定义操作错误。 */
export class DefinitionError extends Error {}

const unavailable = "此子代理不在所选范围的原生定义目录内，或其定义是链接，不能编辑或删除。";
const conflict = "子代理定义已变化，请刷新后重试。";
const invalid = "原定义无法安全解析或保留，请检查 Markdown 文件后重试。";
const statOptions = { bigint: true } as const;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

interface OriginalDefinition {
  /** 用于保留权限的原文件状态。 */
  stat: BigIntStats;
  /** 用于拒绝外部写入与文件替换的状态签名。 */
  stamp: string;
  /** 拼接编辑后的文件时使用的原文。 */
  content: string;
  /** 由 SDK 校验及读取的原定义。 */
  parsed: AgentDefinition;
}

function signature(stat: BigIntStats) {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

/** 同时核对文件及所有目录分量；拒绝本层内外的链接和硬链接。 */
function localStat(file: string) {
  const stat = lstatSync(file, statOptions);
  if (!stat.isFile() || stat.nlink !== 1n || relative(file, realpathSync.native(file))) {
    throw new DefinitionError(unavailable);
  }
  return stat;
}

function readOriginal(file: string, scope: Scope, agent: DiscoveredAgent): OriginalDefinition {
  const stat = localStat(file);
  const stamp = signature(stat);
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  let content: string;
  try {
    if (signature(fstatSync(fd, statOptions)) !== stamp) throw new DefinitionError(conflict);
    content = decoder.decode(readFileSync(fd));
    if (signature(localStat(file)) !== stamp) throw new DefinitionError(conflict);
  } finally {
    closeSync(fd);
  }
  const parsed = parseAgent(file, content, scope);
  if (parsed.name !== agent.name || (agent.description !== undefined && parsed.description !== agent.description) ||
      (agent.systemPrompt !== undefined && parsed.systemPrompt !== agent.systemPrompt)) {
    throw new DefinitionError(conflict);
  }
  return { stat, stamp, content, parsed };
}

function field(value: unknown, label: string) {
  if (typeof value !== "string" || !value.trim() || value.includes("\0")) {
    throw new DefinitionError(`请填写${label}。`);
  }
  return value.trim().replace(/\r\n?/g, "\n");
}

/** 只替换 description 的标量范围，保留注释、原编码风格及未声明字段。 */
function replaceDescription(metadata: string, value: string) {
  const doc = parseDocument(metadata);
  if (doc.errors.length || !isMap(doc.contents)) throw new DefinitionError(invalid);
  const node = doc.contents.items.find(pair => isScalar(pair.key) && pair.key.value === "description")?.value;
  if ((!isScalar(node) && !isAlias(node)) || !node.range) throw new DefinitionError(invalid);
  const [start, end] = node.range;
  // SDK 会移除 YAML 中的 HTML 注释；转义小于号可使用户输入按原值回读。
  let replacement = JSON.stringify(value).replaceAll("<", "\\u003c");
  if (isScalar(node) && (node.type === "BLOCK_FOLDED" || node.type === "BLOCK_LITERAL")) {
    const block = metadata.slice(start, end);
    const comment = /^[|>][^\s]*([^\r\n]*)/.exec(block)?.[1] ?? "";
    const ending = /(?:\r\n|[\r\n])(?:[ \t]*(?:\r\n|[\r\n]))*$/.exec(block)?.[0] ?? "";
    replacement += comment + ending;
  }
  return metadata.slice(0, start) + replacement + metadata.slice(end);
}

function editedContent(file: string, scope: Scope, original: OriginalDefinition, request: DefinitionChange) {
  const description = field(request.whenToUse, "适用场景");
  const prompt = field(request.systemPrompt, "系统提示词");
  const { content, parsed } = original;
  if (description === parsed.description && prompt === parsed.systemPrompt) return content;

  // 与 SDK 一致，允许 Markdown 在分隔线之前带有 HTML 注释。
  const open = /^(?:(?:\s*<!--[\s\S]*?-->)+\s*)?---[ \t]*(\r\n|[\r\n])/.exec(content);
  if (!open) throw new DefinitionError(invalid);
  const start = open[0].length;
  const eol = open[1];
  const close = /(^|\r\n|[\r\n])---[ \t]*(?=\r\n|[\r\n]|$)/.exec(content.slice(start));
  if (!close) throw new DefinitionError(invalid);
  const end = start + close.index + close[1].length;
  const body = start + close.index + close[0].length;
  const metadata = content.slice(start, end);
  const next = content.slice(0, start) + (description === parsed.description ? metadata : replaceDescription(metadata, description)) +
    content.slice(end, body) + (prompt === parsed.systemPrompt ? content.slice(body) : `${eol}${eol}${prompt.replaceAll("\n", eol)}${eol}`);
  try {
    const changed = parseAgent(file, next, scope);
    const options = { rawKeys: true, level: "fatal", location: file } as const;
    const before = parseFrontmatter(content, options).frontmatter;
    if (changed.name === parsed.name && changed.description === description && changed.systemPrompt === prompt &&
        Bun.deepEquals({ ...before, description }, parseFrontmatter(next, options).frontmatter)) return next;
  } catch {
    // 不返回解析器的原文或在校验失败后写回文件。
  }
  throw new DefinitionError(invalid);
}

function ensureUnchanged(file: string, stamp: string) {
  try {
    if (signature(localStat(file)) === stamp) return;
  } catch {
    // 原文件消失或变成链接同样属于版本冲突。
  }
  throw new DefinitionError(conflict);
}

async function replace(file: string, content: string, stat: BigIntStats, stamp: string) {
  const temp = join(dirname(file), `.omp-definition-${randomUUID()}.tmp`);
  const handle = await open(temp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(content, "utf8");
      await handle.chmod(Number(stat.mode & 0o777n));
    } finally {
      await handle.close();
    }
    // 发布前再次确认，校验与替换之间不让出当前进程的执行权。
    ensureUnchanged(file, stamp);
    renameSync(temp, file);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** SDK 跟随链接进行发现，此处只在全局根内读取回退候选，不执行写入。 */
function globalNames(root: string, directory: string) {
  const withinRoot = (path: string) => {
    const difference = relative(root, path);
    return difference !== ".." && !difference.startsWith(`..${sep}`) && !isAbsolute(difference);
  };
  const names = new Set<string>();
  try {
    const localDir = realpathSync.native(directory);
    if (!withinRoot(localDir)) return names;
    for (const entry of readdirSync(localDir, { withFileTypes: true })) {
      if (!entry.name.endsWith(".md") || (!entry.isFile() && !entry.isSymbolicLink())) continue;
      const file = join(localDir, entry.name);
      try {
        const real = realpathSync.native(file);
        if (!withinRoot(real) || !lstatSync(real).isFile()) continue;
        names.add(parseAgent(file, readFileSync(real, "utf8"), "user").name);
      } catch {
        // 与发现一致，不把不可读取或无效的定义选作回退。
      }
    }
  } catch {
    // 全局 agents 目录可能尚未创建。
  }
  return names;
}

/** 创建与宿主所选项目及全局配置根绑定的定义操作入口。 */
export function createDefinitionStore(cwd: string, agentDir: string) {
  const root = resolve(agentDir);
  // 当前项目没有本级 agents 时 SDK 可发现最近的上级目录，但这里没有上级根的写入授权。
  const dirs = { project: join(getProjectAgentDir(resolve(cwd)), "agents"), user: join(root, "agents") };
  const key = randomBytes(32);
  let names: Promise<Set<string>> | undefined;

  function target(agent: DiscoveredAgent) {
    const { source, filePath } = agent;
    if ((source !== "project" && source !== "user") || !filePath?.endsWith(".md") || !isAbsolute(filePath)) {
      throw new DefinitionError(unavailable);
    }
    const file = resolve(filePath);
    if (relative(dirname(file), dirs[source])) throw new DefinitionError(unavailable);
    return { file, scope: source as Scope };
  }

  function revision(file: string, scope: Scope, name: string, original: OriginalDefinition) {
    return createHmac("sha256", key).update(JSON.stringify([file, scope, name, original.stamp]))
      .update(original.content).digest("hex");
  }

  return {
    /** 提供当前可编辑定义的版本、展示路径与删除影响。 */
    async describe(agent: DiscoveredAgent): Promise<DefinitionDescription | undefined> {
      try {
        const { file, scope } = target(agent);
        const original = readOriginal(file, scope, agent);
        // 并行生成一个快照时只枚举一次低优先级的全局候选，不跨刷新缓存。
        if (scope === "project") {
          names ??= Promise.resolve().then(() => globalNames(root, dirs.user)).finally(() => { names = undefined; });
        }
        const hasUser = scope === "project" && (await names)?.has(agent.name);
        const fallback = hasUser ? "user" : getBundledAgent(agent.name) ? "bundled" : undefined;
        return { revision: revision(file, scope, agent.name, original), path: file, ...(fallback && { fallback }) };
      } catch {
        return undefined;
      }
    },

    /** 只改变已确认版本的原文件，发现刷新由调用方单独负责。 */
    async change(agent: DiscoveredAgent, request: DefinitionChange): Promise<void> {
      if (!request || (request.type !== "edit" && request.type !== "delete") || typeof request.revision !== "string") {
        throw new DefinitionError("子代理定义请求无效。");
      }
      const { file, scope } = target(agent);
      if (request.name !== agent.name || request.scope !== scope) throw new DefinitionError(conflict);
      let original;
      try {
        original = readOriginal(file, scope, agent);
      } catch (error) {
        if (error instanceof DefinitionError) throw error;
        throw new DefinitionError(conflict);
      }
      if (request.revision !== revision(file, scope, agent.name, original)) throw new DefinitionError(conflict);
      try {
        if (request.type === "delete") {
          ensureUnchanged(file, original.stamp);
          unlinkSync(file);
        } else {
          const next = editedContent(file, scope, original, request);
          if (next !== original.content) await replace(file, next, original.stat, original.stamp);
        }
      } catch (error) {
        if (error instanceof DefinitionError) throw error;
        throw new DefinitionError("无法修改子代理定义，请检查所选目录和文件的读写权限。");
      }
    },
  };
}
