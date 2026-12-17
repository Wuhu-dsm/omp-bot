/** 主输入器上方紧凑展示当前运行中的子代理，点击直接展开右侧详情抽屉。 */
import { AgentAvatar } from './avatar';
import { useSubagents } from './context';
import { agentIntent, isActiveAgent, statusText } from './model';

/** 仅在存在至少 1 个活跃运行中的子代理时渲染，无活跃实例时不占空间。 */
export function RunningSubagentsBar() {
  const navigation = useSubagents();
  if (!navigation) return null;
  const running = [...navigation.view.agents.values()].filter(isActiveAgent);
  if (!running.length) return null;

  return <div className="sa-running-bar" role="region" aria-label="运行中的子代理" data-running-subagents={running.length}>
    {running.length > 1 && <span className="sa-running-count">{running.length} 位运行中</span>}
    <div className="sa-running-list">
      {running.map(agent => {
        const status = navigation.stopping(agent) ? 'stopping' : agent.status;
        const intent = agentIntent(agent);
        const label = statusText[status];
        return <button key={agent.key} type="button" className="sa-running-pill"
          data-subagent-id={agent.id} data-subagent-status={status}
          title={intent ? `${agent.name} · ${intent}` : agent.name}
          aria-label={`${agent.name} · ${label}${intent ? `，${intent}` : ''}，打开详情`}
          onClick={event => navigation.open(agent.key, event.currentTarget)}>
          <AgentAvatar avatar={agent.avatar} size={18} active />
          <span className="sa-running-name">{agent.name}</span>
          {intent && <span className="sa-running-intent">{intent}</span>}
          {status !== 'running' && <span className="sa-running-badge" data-event-status={status}>{label}</span>}
        </button>;
      })}
    </div>
  </div>;
}
