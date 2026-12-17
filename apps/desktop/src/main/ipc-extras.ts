/** 主进程 IPC 辅助构造器：收敛计划另存对话框与自定义供应商操作，保持 ipc-handlers.ts 精简。 */
import { dialog, type BrowserWindow } from 'electron';
import type { HostControlFacade } from '@omp-bot/host-core';
import type { ModelSummary, SessionPlanSaveParams, SessionPlanSaveResult } from '@omp-bot/protocol';
import type { FetchProviderModelsInput, ProviderSummary, SaveProviderInput } from '../shared/desktop';
import { fetchProviderModels, listProviders, removeProvider, saveProvider } from './custom-providers';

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
