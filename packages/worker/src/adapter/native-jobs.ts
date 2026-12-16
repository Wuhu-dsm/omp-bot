/** 桌面 S2 只在真实展示通知中读取原生组件或请求原生说明。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import type { AsyncJob, AsyncJobManager } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import { redactWidgetSample } from "@oh-my-pi/pi-coding-agent/job-widgets/author";
import type { JobWidgetRegistry } from "@oh-my-pi/pi-coding-agent/job-widgets/types";
import { AgentRegistry } from "@oh-my-pi/pi-coding-agent/registry/agent-registry";
import type { AsyncJobTree } from "@oh-my-pi/pi-coding-agent/session/agent-session-types";
import type { SessionJobItem, SessionListJobsParams } from "@omp-bot/protocol";
import { projectJobWidget } from "./native-job-widget.ts";
import { redactSdkText } from "./session-events.ts";

interface Owner {
  /** SDK 真实所有者标识。 */
  id: string;
  /** 已脱敏的所有者显示名。 */
  name: string;
}

interface Presentation {
  /** SDK 自带的组件注册表；桌面不编写生成逻辑。 */
  widgets?: JobWidgetRegistry;
  /** 每个实际登记对象在首次移交时的原所有者。 */
  transferred: WeakMap<AsyncJob, Owner>;
}

const presentations = new WeakMap<AgentSession, Presentation>();

/** 作业输出与原生生成输入使用相同的凭证识别，再保留桌面常见键值的脱敏。 */
export function redactNativeJobText(text: string, session: AgentSession): string {
  return redactWidgetSample(redactSdkText(text, session));
}

function ownerName(session: AgentSession, id: string): string {
  if (id === session.getAgentId()) return "主会话";
  return redactNativeJobText(AgentRegistry.global().get(id)?.displayName ?? "子代理", session).slice(0, 512);
}

/** 在 SDK 内部查询保持被动，只把明确的桌面展示交给同一个原生注册表。 */
export function bindNativeJobs(session: AgentSession): void {
  // 根 SDK 会话实际持有 AsyncJobManager；其 API 只向子级暴露只读 widgets 属性。
  const manager = session.asyncJobManager as AsyncJobManager | undefined;
  const widgets = manager?.widgets;
  const transferred: Presentation["transferred"] = new WeakMap();
  presentations.set(session, { widgets, transferred });
  if (!manager) return;
  if (widgets) manager.widgets = {
    // SDK 内部 inspect/wait 及其镜像未展示原生组件；避免隐式标记 shown 或启动刷新计时。
    view: () => undefined,
    caption: () => undefined,
    requestCaption: () => {},
    subscribe: () => () => {},
    forget: id => widgets.forget(id),
    dispose: () => widgets.dispose(),
  };
  const transfer = manager.transferJobs;
  manager.transferJobs = (from, to) => {
    const moved = transfer.call(manager, from, to);
    if (moved.length) {
      const fromOwner = { id: from, name: ownerName(session, from) };
      for (const { id } of moved) {
        const job = manager.getJob(id);
        if (job && !transferred.has(job)) transferred.set(job, fromOwner);
      }
    }
    return moved;
  };
}

/** 非正式 S2 会话保留旧版作业查询行为。 */
export function usesNativeJobs(session: AgentSession): boolean {
  return presentations.has(session);
}

/** 关闭桌面根会话时，先让原生受管 Shell 真正退出，避免 SDK 外部宿主的退休路径仅释放观察。 */
export async function terminateNativeJobTree(session: AgentSession): Promise<void> {
  const manager = session.asyncJobManager;
  const ownerId = session.getAgentId();
  if (!manager || !ownerId) return;
  const tree = session.getAsyncJobTree({ recentLimit: Infinity });
  if (tree?.rootId !== ownerId) return;
  const settling: Promise<void>[] = [];
  for (const item of tree.running) {
    const job = manager.getJob(item.id);
    if (job?.origin === "shellChild" && manager.cancel(item.id, { ownerId: item.ownerId })) {
      settling.push(job.promise);
    }
  }
  for (const item of tree.recent) {
    if (item.status !== "cancelled" || item.endTime !== undefined) continue;
    const job = manager.getJob(item.id);
    if (job?.origin === "shellChild" && job.ownerId === item.ownerId) settling.push(job.promise);
  }
  await Promise.all(settling);
}

/** 基于原生树建立路径索引；无该树证据时不猜测层级。 */
export function jobOwnerPaths(session: AgentSession, tree: AsyncJobTree | null): (id: string) => Owner[] | undefined {
  const root = tree?.rootId;
  const parents = new Map(tree?.agents.map(row => [row.id, row.parentId]));
  const paths = new Map<string, Owner[] | undefined>();
  if (root) paths.set(root, [{ id: root, name: "主会话" }]);
  return id => {
    if (!root) return undefined;
    if (paths.has(id)) return paths.get(id);
    const path: Owner[] = [];
    const seen = new Set<string>();
    for (let cursor: string | undefined = id; cursor && !seen.has(cursor); cursor = parents.get(cursor)) {
      if (cursor === root) {
        path.push({ id: root, name: "主会话" });
        const ordered = path.reverse();
        paths.set(id, ordered);
        return ordered;
      }
      seen.add(cursor);
      path.push({ id: cursor, name: ownerName(session, cursor) });
    }
    paths.set(id, undefined);
  };
}

/** 只增强已由 SDK 树核验的作业；显示名不参与控制。 */
export function showNativeJob(
  session: AgentSession,
  job: AsyncJob,
  item: SessionJobItem,
  display?: SessionListJobsParams["display"],
  ownerPath?: Owner[],
): void {
  const presentation = presentations.get(session);
  if (!presentation) return;
  const root = session.getAgentId();
  const owned = root !== undefined && job.ownerId === root;
  item.ownerName = ownerPath?.at(-1)?.name ?? ownerName(session, item.ref.ownerId);
  if (root && owned && !ownerPath) item.ownerPath = [{ id: root, name: item.ownerName }];
  else if (ownerPath) item.ownerPath = ownerPath;
  const original = presentation.transferred.get(job);
  item.originOwnerId = original?.id !== item.ref.ownerId ? original?.id : undefined;
  if (item.originOwnerId && original) item.originOwnerName = original.name;
  if (owned && job.status === "running") item.canCancel = true;

  const widgets = presentation.widgets;
  if (!widgets || (display !== "overview" && display !== "full")) return;
  const clean = (text: string) => redactNativeJobText(text, session).slice(0, 512);
  if (job.status === "running") {
    if (display === "full") widgets.requestCaption(job);
    else if (owned && job.agentId === undefined) {
      const view = widgets.view(job);
      if (view) item.widget = projectJobWidget(view, clean);
    }
  }
  const caption = widgets.caption(job);
  if (caption) item.caption = clean(caption);
}
