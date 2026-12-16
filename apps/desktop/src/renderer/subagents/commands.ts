/** 定向命令只使用最新的会话、主轮与实际实例控制权。 */
import type { SubagentCommand } from '@omp-bot/protocol';
import type { Chat, Draft } from '../model';
import { controlTarget, turnCollaboration } from './model';

type AgentDraft = Pick<Draft, 'text' | 'selection'>;
type CommandResult = 'accepted' | 'rejected' | 'unavailable';
const blank: AgentDraft = { text: '' };

/** 每个会话共享一个控制器；切换详情、回看或收起不会挪用草稿或回执。 */
export class AgentCommands {
  private readonly drafts = new Map<string, AgentDraft>();
  private readonly versions = new Map<string, number>();
  private readonly pending = new Map<string, SubagentCommand['action']>();
  private readonly listeners = new Set<() => void>();
  private revision = 0;
  private pendingRevision = 0;

  constructor(
    private readonly current: () => Chat | undefined,
    private readonly send: (id: string, epoch: number, command: SubagentCommand) => Promise<boolean>,
  ) {}

  /** 组件重新挂载后也能收到仍在途的命令回执。 */
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** React 以版本判断命令或草稿是否刚改变。 */
  snapshot = () => this.revision;

  /** 草稿和光标变化不会重绘主流或审批卡。 */
  pendingState() {
    return this.pendingRevision;
  }

  private changed(pending = false) {
    this.revision++;
    if (pending) this.pendingRevision++;
    for (const listener of this.listeners) listener();
  }

  /** 查询单个实例草稿；未输入时不分配。 */
  draft(key: string): AgentDraft {
    return this.drafts.get(key) ?? blank;
  }

  /** 查询等待回执或已受理的停止，不用于改变真实终态。 */
  action(key: string): SubagentCommand['action'] | undefined {
    return this.pending.get(key);
  }

  /** 选区只属于目标；文字版本独立于光标变化。 */
  edit(key: string, patch: Partial<AgentDraft>): void {
    const old = this.draft(key);
    if (patch.text !== undefined && patch.text !== old.text) this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
    this.drafts.set(key, { ...old, ...patch });
    this.changed();
  }

  /** 执行用户明确选择的动作；不重试、不转投其它实例或主会话。 */
  async run(key: string, action: SubagentCommand['action']): Promise<CommandResult> {
    const chat = this.current();
    const turn = chat?.turns?.at(-1);
    if (!chat || !turn || this.pending.has(key)) return 'unavailable';
    const agent = turnCollaboration(turn).agents.get(key);
    const epoch = agent && controlTarget(chat, agent);
    const text = this.draft(key).text;
    if (!agent || epoch === undefined || (action === 'send' && !text.trim())) return 'unavailable';
    const version = this.versions.get(key);
    const identity = { agentId: agent.id, turnId: agent.turnId };
    this.pending.set(key, action);
    this.changed(true);
    let accepted = false;
    try {
      accepted = await this.send(chat.id, epoch, action === 'stop' ? { ...identity, action } : { ...identity, action, text });
      if (accepted && action === 'send' && this.versions.get(key) === version) this.drafts.delete(key);
      return accepted ? 'accepted' : 'rejected';
    } catch {
      return 'rejected';
    } finally {
      if (!accepted || action === 'send') {
        this.pending.delete(key);
        this.changed(true);
      }
    }
  }
}
