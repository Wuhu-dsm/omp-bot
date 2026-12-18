/** 主进程 IPC 辅助构造器：收敛计划另存对话框与自定义供应商操作，保持 ipc-handlers.ts 精简。 */
import { dialog, type BrowserWindow } from 'electron';
import type { HostControlFacade } from '@omp-bot/host-core';
import type { ImageAnchor, InputAttachment, InputImagePosition, ModelSummary, ProviderScope, SessionPlanSaveParams, SessionPlanSaveResult } from '@omp-bot/protocol';
import type { FetchProviderModelsInput, ProviderSummary, SaveProviderInput } from '../shared/desktop';
import type { ComposerAsset } from '../shared/input';
import { fetchProviderModels, listProviders, removeProvider, saveProvider } from './custom-providers';
import { resolveImagePositions } from './input-assets';

interface ResolvedInput {
  /** 原件经现有窗口/会话权限核验。 */ attachments?: InputAttachment[];
  /** 定位结果只使用经核验的原件下标。 */ imagePositions?: InputImagePosition[];
}

/** 弹出系统保存框并委托内核写出计划正文。 */
export async function handlePlanSave(
  win: BrowserWindow,
  host: HostControlFacade,
  id: string,
  params?: SessionPlanSaveParams & { /** 是否弹出系统保存框。 */ pickPath?: boolean; /** 建议文件名。 */ suggestedName?: string },
): Promise<SessionPlanSaveResult | null> {
  let targetPath = params?.targetPath;
  if (params?.pickPath && !targetPath) {
    const picked = await dialog.showSaveDialog(win, {
      title: '另存计划文件',
      defaultPath: params.suggestedName || 'PLAN.md',
      buttonLabel: '保存',
      filters: [{ name: 'Markdown 文档', extensions: ['md'] }, { name: '所有文件', extensions: ['*'] }],
      properties: ['showOverwriteConfirmation'],
    });
    if (picked.canceled || !picked.filePath) return null;
    targetPath = picked.filePath;
  }
  return host.planSave(id, { targetPath, content: params?.content });
}

/** 构造带会话级防重入锁的草稿附件核验器（供 sendPrompt 与 guided-goal 共用）。 */
export function createTabAssetResolver(
  host: HostControlFacade,
  preparing: Set<string>,
  unassigned: (cwd: string) => boolean,
  resolveAssets: (scope: ProviderScope, assets: ComposerAsset[]) => Promise<InputAttachment[]>,
) {
  return async (id: string, assets: ComposerAsset[] | undefined, text: string, anchors?: ImageAnchor[]): Promise<ResolvedInput> => {
    if (!assets?.length) {
      resolveImagePositions(text, undefined, undefined, anchors);
      return {};
    }
    const tab = host.listTabs().find(item => item.tabId === id);
    if (!tab || preparing.has(id)) throw new Error('附件所属会话不可用');
    preparing.add(id);
    const scope: ProviderScope = { tabId: id, cwd: unassigned(tab.cwd) ? '' : tab.cwd, sessionPath: tab.sessionPath ?? undefined };
    let verified: InputAttachment[];
    try { verified = await resolveAssets(scope, assets); }
    catch (error) { preparing.delete(id); throw error; }
    if (!preparing.delete(id)) throw new Error('附件发送已停止');
    const imagePositions = resolveImagePositions(text, assets, verified, anchors);
    return { attachments: verified, ...(imagePositions && { imagePositions }) };
  };
}

/** 构造自定义供应商配置 IPC 动作集合。 */
export function createCustomProviderActions(
  agentDir: string,
  invalidate: () => Promise<void>,
  loadModels: () => Promise<{ models: ModelSummary[] }>,
) {
  return {
    list: async (): Promise<ProviderSummary[]> => listProviders(agentDir),
    save: async (input: SaveProviderInput): Promise<{ providers: ProviderSummary[]; models: ModelSummary[] }> => {
      const list = await saveProvider(agentDir, input);
      await invalidate();
      const catalog = await loadModels();
      return { providers: list, models: catalog.models };
    },
    remove: async (id: string): Promise<{ providers: ProviderSummary[]; models: ModelSummary[] }> => {
      const list = await removeProvider(agentDir, id);
      await invalidate();
      const catalog = await loadModels();
      return { providers: list, models: catalog.models };
    },
    fetchModels: async (input: FetchProviderModelsInput) => fetchProviderModels(agentDir, input),
  };
}
