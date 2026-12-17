/** 统一处理从历史轮次与侧栏菜单创建分支：运行中会话走活会话无损克隆，冷态会话零进程冷读。 */
import type { Desktop } from '../../shared/desktop';
import { message } from '../components/ui';
import type { Chat, Draft, ModelSummary, Project, Turn, Workbench } from '../model';
import { choicesFromHistory } from '../model-options';
import type { WorkspaceModels } from '../provider-scope';
import { historyTurns } from './reduce';

interface BranchDeps {
  /** 桌面受限客户端。 */ client: Desktop;
  /** 读取当前工作台状态。 */ get: () => Workbench;
  /** 局部更新工作台状态。 */ set: (patch: Partial<Workbench> | ((state: Workbench) => Partial<Workbench>)) => void;
  /** 工作区模型目录缓存。 */ catalogs: WorkspaceModels;
  /** 将路径归一化为项目摘要。 */ project: (cwd: string) => Project;
  /** 构建空白草稿。 */ blank: (model?: ModelSummary) => Draft;
}

interface BranchCut {
  /** 新分支保留的轮次切片。 */ turns: Turn[];
  /** 截止轮次。 */ last: Turn;
  /** SDK 分叉锚点 ID。 */ anchorId: string;
  /** 对应结算标记 ID。 */ settlementId?: string;
  /** 从问答记录分叉时的问答索引。 */ answerIndex?: number;
  /** 新分支默认标题。 */ title: string;
}

/** 切出指定轮次（及可选问答位置）的可继承记录；未完成轮不允许作为分支锚点。 */
function cutBranchTurns(source: Chat, turnsSource: Turn[], turnId: string, through?: number): BranchCut | undefined {
  const index = turnsSource.findIndex(t => t.id === turnId);
  if (index < 0) {
    message.warning('未找到目标对话轮次');
    return;
  }
  const turns = turnsSource.slice(0, index + 1)
    .map(t => t.vote || t.answerVotes || t.workerTurnId || t.blocks.some(b => b.kind === 'subagent-event')
      ? { ...t, vote: undefined, answerVotes: undefined, replayed: true as const } : t);
  const last = turns.at(-1)!;
  if (last.ended === undefined) {
    message.warning('请等待该轮完成后再创建分支');
    return;
  }
  const anchorId = last.anchorId;
  if (!anchorId) {
    message.warning('该轮尚无可继承的记录');
    return;
  }
  let answerIndex = source.fork?.anchorId === anchorId ? source.fork.answerIndex : undefined;
  if (through !== undefined) {
    const blocks = last.blocks.slice(0, through + 1);
    answerIndex = blocks.filter(b => b.kind === 'answers' && b.rows[0]?.operation === undefined).length - 1;
    turns[turns.length - 1] = { ...last, blocks, context: undefined, usage: undefined, usageCoverage: undefined, error: undefined };
  }
  return { turns, last, anchorId, settlementId: last.settlementId, answerIndex, title: `分支 · ${source.title}` };
}

/** 绑定对话流轮次分叉与侧栏菜单「创建分支」动作。 */
export function bindBranchActions({ client, get, set, catalogs, project, blank }: BranchDeps) {
  const inFlight = new Set<string>();

  async function forkFromChat(
    source: Chat,
    turnsSource: Turn[],
    turnId: string,
    through?: number,
    inheritedDraft?: Draft,
  ): Promise<void> {
    const cut = cutBranchTurns(source, turnsSource, turnId, through);
    if (!cut) return;
    const draftBase = inheritedDraft ?? source.draft;
    const isLiveRunning = (source.running || source.tab?.isStreaming) && source.tab?.status === 'ready';

    if (isLiveRunning && source.tab) {
      const lockKey = `${source.id}:${turnId}:${through ?? ''}`;
      if (inFlight.has(lockKey)) return;
      inFlight.add(lockKey);
      try {
        const cloned = await client.host.cloneBranch(source.id, source.tab.runtimeEpoch, {
          anchorId: cut.anchorId,
          settlementId: cut.settlementId,
          answerIndex: cut.answerIndex,
          title: cut.title,
        });
        const branch: Chat = {
          ...project(source.cwd),
          name: source.name,
          ...(source.projectCwd && { projectCwd: source.projectCwd }),
          id: cloned.sessionPath,
          path: cloned.sessionPath,
          turns: cut.turns,
          source: source.id,
          pinned: false,
          title: cloned.title,
          draft: { ...blank(draftBase.model), choices: draftBase.choices },
          updated: Date.now(),
          queue: [],
          requests: [],
          running: false,
          paused: false,
        };
        set(s => ({ chats: [branch, ...s.chats.filter(item => item.id !== branch.id)] }));
        if (get().active === source.id) {
          message.success(`已创建分支「${cloned.title}」`, {
            action: { label: '打开分支', onClick: () => get().open(branch.id) },
          });
        } else {
          get().open(branch.id);
          message.success(`已创建分支「${cloned.title}」`);
        }
      } catch (err) {
        message.error(`创建分支失败：${(err as Error).message.replace(/^\w+: /, '')}`);
      } finally {
        inFlight.delete(lockKey);
      }
      return;
    }

    const sourcePath = source.path ?? source.fork?.sourcePath;
    if (!sourcePath) return void message.warning('该轮尚无可继承的记录');
    const id = crypto.randomUUID();
    const branch: Chat = {
      ...project(source.cwd),
      name: source.name,
      ...(source.projectCwd && { projectCwd: source.projectCwd }),
      id,
      turns: cut.turns,
      source: source.id,
      pinned: false,
      title: cut.title,
      fork: {
        sourcePath,
        anchorId: cut.anchorId,
        settlementId: cut.settlementId,
        answerIndex: cut.answerIndex,
        title: cut.title,
      },
      draft: { ...blank(draftBase.model), choices: draftBase.choices },
      updated: Date.now(),
      queue: [],
      requests: [],
      running: false,
      paused: false,
    };
    set(s => ({ chats: [branch, ...s.chats] }));
    get().open(id);
  }

  function fork(turnId: string, through?: number) {
    const source = get().chats.find(item => item.id === get().active);
    if (!source?.turns) return;
    void forkFromChat(source, source.turns, turnId, through);
  }

  async function forkSession(chatId: string): Promise<void> {
    if (get().worktreeBusy) return;
    const source = get().chats.find(item => item.id === chatId);
    if (!source) return;
    let turns = source.turns;
    let inheritedDraft = source.draft;
    if (!turns) {
      if (!source.path) {
        message.warning('该会话尚无可分支的历史记录');
        return;
      }
      try {
        const [entries, models] = await Promise.all([
          client.cold.readTranscript(source.path),
          catalogs.read(source),
        ]);
        turns = historyTurns(entries);
        const latest = entries.findLast(e => e.modelId || e.recording?.selection);
        const selection = latest?.recording?.selection;
        const model = latest && models.find(m =>
          m.id === (selection?.id ?? latest.modelId) && m.provider === (selection?.provider ?? latest.provider));
        inheritedDraft = {
          ...source.draft,
          model: source.draft.model ?? (latest ? model : models[0]),
          choices: { ...choicesFromHistory(entries), ...source.draft.choices },
        };
      } catch {
        message.error('无法读取会话记录，请检查文件是否仍在原位置');
        return;
      }
    }
    const latestChat = get().chats.find(item => item.id === chatId) ?? source;
    const effectiveTurns = latestChat.turns ?? turns;
    const target = effectiveTurns.findLast(t => t.ended !== undefined && Boolean(t.anchorId));
    if (!target) {
      message.warning(latestChat.running ? '请等待首轮完成后再创建分支' : '该会话尚无可分支的历史记录');
      return;
    }
    await forkFromChat(latestChat, effectiveTurns, target.id, undefined, inheritedDraft);
  }

  return { fork, forkSession };
}
