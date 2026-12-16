/** 为结构编辑与语言服务补充原生审批目标；只应用本次结构编辑捕获的预览。 */
import { AsyncLocalStorage } from "node:async_hooks";
import { statSync } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import type { AgentTool } from "@oh-my-pi/pi-agent-core";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { ExtensionToolWrapper } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/wrapper";
import { LSP_READONLY_ACTIONS } from "@oh-my-pi/pi-coding-agent/lsp/servers";
import { approvalCacheKeyForPath } from "@oh-my-pi/pi-coding-agent/tools/approval-cache";
import { approvalTreeSearchKey } from "@oh-my-pi/pi-coding-agent/tools/approval-targets";
import { hasGlobPathChars, normalizePathLikeInput, parseSearchPath, resolveToCwd } from "@oh-my-pi/pi-coding-agent/tools/path-utils";
import type { ApprovalInvocation } from "./approval-scope.ts";

const astPathError = "请在 paths 中逐一列出要修改的具体文件，不能使用目录或通配符";

function astPaths(args: Record<string, unknown>, cwd: string): string[] {
  if (!Array.isArray(args.paths) || !args.paths.length) throw new Error(astPathError);
  return args.paths.map(path => {
    if (typeof path !== "string") throw new Error(astPathError);
    const entry = normalizePathLikeInput(path);
    if (!entry || hasGlobPathChars(entry) || entry.includes("://")) throw new Error(astPathError);
    const file = resolveToCwd(entry, cwd);
    // 原生多文件解析会将路径组合成 glob；展开后的上级路径也不得带通配符。
    if (hasGlobPathChars(file)) throw new Error(astPathError);
    return file;
  });
}

async function verifyAstFile(file: string): Promise<string> {
  if (!(await lstat(file, { throwIfNoEntry: false }))?.isFile()) throw new Error(astPathError);
  return realpath(file);
}

function lspEntries(args: Record<string, unknown>, cwd: string): string[] {
  const { action, file } = args;
  if (typeof action !== "string" || !LSP_READONLY_ACTIONS.has(action) || action === "status" || typeof file !== "string" || !file) return [];
  if (file === "*" && action !== "diagnostics" && action !== "symbols") return [];
  if (action !== "diagnostics" || !file.includes(";")) return [file];
  // 和 SDK 一样，整个字符串能定位到文件时不将分号解释为分隔符。
  const parts = file.split(";").map(part => part.trim()).filter(Boolean);
  return parts.length > 1 && !statSync(resolveToCwd(file, cwd), { throwIfNoEntry: false }) ? parts : [file];
}

function lspTreeBase(entry: string, action: unknown, cwd: string): string | undefined {
  if (entry === "*") return cwd;
  if (action !== "diagnostics" || !hasGlobPathChars(entry)) return undefined;
  if (statSync(resolveToCwd(entry, cwd), { throwIfNoEntry: false })?.isFile()) return undefined;
  return resolveToCwd(parseSearchPath(entry).basePath, cwd);
}

/** 把文件目标补到真正执行原生审批的实例；桌面只改行为说明，不替换 SDK 参数定义。 */
export function bindCodeToolPolicy(session: AgentSession, tool: AgentTool): void {
  if (tool.name !== "ast_edit" && tool.name !== "lsp") return;
  // SDK 的外层代理不会为后加字段建 getter，审批直接读取它持有的原生工具。
  const native: AgentTool | undefined = tool instanceof ExtensionToolWrapper
    ? Object.getOwnPropertyDescriptor(tool, "tool")?.value : undefined;
  if (!native || native.name !== tool.name) throw new Error(`无法绑定原生工具审批：${tool.name}`);
  const cwd = (): string => session.sessionManager.getCwd();
  if (tool.name === "ast_edit") {
    native.approvalRestrictionPaths = args => astPaths(args as Record<string, unknown>, cwd());
    const staging = /^- Matches are STAGED [^\n]*$/m;
    const immediate = "- This desktop tool immediately writes the changes after any required approval. No resolve step or preview-only mode. Do not call it for preview-only requests; use ast_grep to inspect matches instead.";
    if (!native.description.includes(immediate)) {
      if (!staging.test(native.description)) throw new Error("无法识别原生结构编辑的预览说明");
      native.description = native.description.replace(staging,
        `${immediate}\n- List each existing local file explicitly in paths. Directories, globs, and URLs are not accepted.`);
    }
    native.examples = native.examples?.map(example => {
      if (!("call" in example) || !Array.isArray(example.call.paths)) return example;
      return { ...example, call: { ...example.call, paths: example.call.paths.map((path: string) => path.replace("**/*", "example")) } };
    });
    return;
  }
  native.approvalRestrictionPaths = args => {
    const base = cwd();
    return lspEntries(args as Record<string, unknown>, base).map(file => resolveToCwd(file, base));
  };
  native.approvalCacheTargets = args => {
    const base = cwd();
    const params = args as Record<string, unknown>;
    const entries = lspEntries(params, base);
    const trees = entries.map(entry => lspTreeBase(entry, params.action, base));
    if (!trees.some(tree => tree !== undefined)) return undefined;
    // 只有涉及递归查询时才提供树键。原生限制检查在有缓存目标时忽略普通路径钩子，故同时提交其余文件和工作目录。
    return [approvalCacheKeyForPath(base), ...entries.map((entry, index) => trees[index] === undefined
      ? approvalCacheKeyForPath(resolveToCwd(entry, base))
      : approvalTreeSearchKey(approvalCacheKeyForPath(trees[index]!)))];
  };
}

type EditQueue = AgentSession["toolChoiceQueue"];
type Invoker = Parameters<EditQueue["registerPendingInvoker"]>[2];
type NativeResult = Awaited<ReturnType<AgentTool["execute"]>>;
interface Preview {
  /** 仅此次预览生成的原生应用或拒绝操作。 */ invoke?: Invoker;
}

/** 保留 SDK 的原生权限判定、结构解析与写入流水，将两步合为一次已授权的工具调用。 */
export class AstEditScope {
  readonly #preview = new AsyncLocalStorage<Preview>();
  #queue?: EditQueue;
  #register?: EditQueue["registerPendingInvoker"];

  /** 不向模型开放能处理其他预览的通用 resolve。非结构编辑的队列保持原样。 */
  public bind(session: AgentSession): void {
    const queue = session.toolChoiceQueue;
    if (this.#queue === queue) return;
    this.dispose();
    this.#queue = queue;
    const register = this.#register = queue.registerPendingInvoker;
    queue.registerPendingInvoker = (id, name, invoke) => {
      const preview = this.#preview.getStore();
      if (name === "ast_edit" && preview) preview.invoke = invoke;
      else register.call(queue, id, name, invoke);
    };
  }

  /** SDK 应用时会重新扫描，目录和通配符不能当作已经逐个授权的具体写入文件。 */
  public apply(call: ApprovalInvocation, run: () => Promise<NativeResult>): Promise<NativeResult> {
    const preview: Preview = {};
    return this.#preview.run(preview, async () => {
      // SDK 可能保留未声明的参数；绝不能把模型自拟的预览开关当作写入指令忽略。
      if (Object.keys(call.args).some(key => key !== "paths" && key !== "ops" && key !== "i")) {
        throw new Error("结构编辑仅接受 paths 和 ops，会直接应用；如需仅预览，请使用 ast_grep 查看匹配项");
      }
      const cwd = call.session.sessionManager.getCwd();
      const paths = astPaths(call.args, cwd);
      const originalTargets = await Promise.all(paths.map(verifyAstFile));
      const result = await run();
      if (result.isError || !preview.invoke) return result;
      const exact = new Set(paths.map(path => resolve(path)));
      if (!result.details.files.every((file: string) => exact.has(resolve(cwd, file)))) throw new Error(astPathError);
      const currentTargets = await Promise.all(paths.map(verifyAstFile));
      if (currentTargets.some((path, index) => path !== originalTargets[index])) throw new Error("结构编辑目标已改变");
      if (!call.live()) throw new Error("结构编辑已取消");
      const applied = await preview.invoke({ action: "apply", reason: "执行本次已授权的结构编辑" }) as NativeResult;
      const details = applied.details.sourceResultDetails;
      const changed = details.files as string[];
      const content = applied.content;
      if (changed.length) content.push({ type: "text", text: `已修改文件：\n${changed.join("\n")}` });
      return { ...applied, details };
    });
  }

  /** 会话撤销时恢复 SDK 队列，不让旧审批上下文传给下一会话。 */
  public dispose(): void {
    if (this.#queue && this.#register) this.#queue.registerPendingInvoker = this.#register;
    this.#queue = undefined;
    this.#register = undefined;
  }
}
