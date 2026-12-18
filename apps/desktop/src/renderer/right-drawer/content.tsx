/** 统一右侧抽屉标签内容分发器：按当前激活标签类别挂载对应内嵌面板。 */
import { BrowserTabPane } from '../browser/drawer';
import { FilesTabPane } from '../files/drawer';
import { JobDrawer, type JobPanel } from '../jobs';
import type { Chat, Turn } from '../model';
import { PlanDrawer } from '../plan';
import { ReviewDrawer, type ReviewPanel } from '../review';
import { StreamPreviewPane } from '../stream/preview-pane';
import { SubagentTabPane, type SubagentRailMemory } from '../subagents/pane';
import type { AgentView, Collaboration } from '../subagents/model';
import { TerminalTabPane } from '../terminal';
import { GoalDetailPane } from './goal-pane';
import type { RightDrawerTab } from './model';
import { PluginsPane } from './plugins-pane';
import { RD_PANE_SWITCH_CLASS } from './styles';
import { useRightDrawerStore } from './store';

interface RightDrawerContentProps {
  /** 当前会话。 */ chat: Chat;
  /** 当前轮次列表。 */ turns: readonly Turn[];
  /** 当前激活标签。 */ activeTab: RightDrawerTab;
  /** 抽屉是否处于通栏放大态。 */ expanded: boolean;
  /** 是否正拖拽调整宽度（用于协调原生浏览器视图）。 */ dragging: boolean;
  /** 是否允许展示计划审阅。 */ planAvailable: boolean;
  /** 改动审阅控制器。 */ review: ReviewPanel;
  /** 后台作业控制器。 */ jobs: JobPanel;
  /** 子代理协作模型。 */ view: Collaboration;
  /** 子代理会话级阅读记忆。 */ memory: SubagentRailMemory;
  /** 当前活跃计时戳。 */ now: number;
  /** 子代理停止中判定。 */ stopping(agent: AgentView): boolean;
  /** 打开指定子代理标签。 */ onOpenAgent(key: string, source: HTMLElement): void;
  /** 打开子代理列表标签。 */ onShowAgentList(): void;
  /** 定位到主输入器审批卡。 */ onLocateApproval(): void;
  /** 发送子代理补充或停止命令。 */ onRunAgent(agent: AgentView, action: 'send' | 'stop'): void;
  /** 请求停止含活跃下级代理的二次确认。 */ onAskStopConfirm(key: string): void;
  /** 标记子代理为已阅。 */ onMarkRead(agent: AgentView): void;
  /** 关闭指定标签。 */ onCloseTab(tab: RightDrawerTab): void;
}

/** 根据激活标签类型渲染对应的统一内嵌面板。 */
export function RightDrawerContent({
  chat,
  turns,
  activeTab,
  expanded,
  dragging,
  planAvailable,
  review,
  jobs,
  view,
  memory,
  now,
  stopping,
  onOpenAgent,
  onShowAgentList,
  onLocateApproval,
  onRunAgent,
  onAskStopConfirm,
  onMarkRead,
  onCloseTab,
}: RightDrawerContentProps) {
  const pane = (() => {
    switch (activeTab.kind) {
      case 'review':
        return <ReviewDrawer panel={review} embedded />;
      case 'files':
        return <FilesTabPane chat={chat} />;
      case 'plan':
        return planAvailable ? (
          <PlanDrawer
            chat={chat}
            expanded={expanded}
            onExpand={value => useRightDrawerStore.getState().setExpanded(chat.id, value)}
            onClose={() => onCloseTab(activeTab)}
            embedded
          />
        ) : null;
      case 'browser':
        return <BrowserTabPane dragging={dragging} />;
      case 'plugins':
        return <PluginsPane chat={chat} />;
      case 'jobs':
        return <JobDrawer panel={jobs} embedded />;
      case 'terminal':
        return <TerminalTabPane chat={chat} terminalId={activeTab.terminalId} onServiceStopped={jobs.refreshServices} />;
      case 'goal':
        return <GoalDetailPane chat={chat} goalId={activeTab.goalId} />;
      case 'subagent':
        return (
          <SubagentTabPane
            chat={chat}
            turns={turns}
            view={view}
            memory={memory}
            agentKey={activeTab.agentKey}
            expanded={expanded}
            now={now}
            stopping={stopping}
            onOpenAgent={onOpenAgent}
            onShowList={onShowAgentList}
            onLocateApproval={onLocateApproval}
            onRun={onRunAgent}
            onAskStopConfirm={onAskStopConfirm}
            onMarkRead={onMarkRead}
          />
        );
      case 'preview':
        return (
          <StreamPreviewPane
            key={activeTab.id}
            current={activeTab.preview}
            onChangeDiff={diff => useRightDrawerStore.getState().patchTab(chat.id, activeTab.id, {
              preview: { ...activeTab.preview, diff },
            })}
          />
        );
    }
  })();
  return <div key={activeTab.id} className={RD_PANE_SWITCH_CLASS}>{pane}</div>;
}
