/** 设置弹窗中的供应商配置界面：支持新增自定义供应商、编辑已有供应商、拉取模型与配置上下文/思考等级。 */
import { Check, Plus, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  DiscoveredProviderModel,
  ProviderApiFormat,
  ProviderModelConfig,
  ProviderModelOverride,
  ProviderSummary,
} from '../../shared/desktop';
import { LoadingState } from '../components/ui';
import { useWorkbench } from '../store';
import {
  API_FORMATS,
  CachedModelOverrideCard,
  CustomProviderModelCard,
  FetchedModelsPanel,
  mergeFetchedModelIntoConfig,
} from './custom-provider-model-editor';
import * as S from './custom-providers.styles';

function asFormat(value?: string): ProviderApiFormat {
  return API_FORMATS.some(item => item.value === value) ? (value as ProviderApiFormat) : 'openai-completions';
}

function formatLabel(value?: string): string {
  return API_FORMATS.find(item => item.value === value)?.label ?? value ?? 'OpenAI Completions';
}

interface DraftProvider {
  /** 原供应商标识；为空表示新建。 */ originalId?: string;
  /** 供应商标识。 */ id: string;
  /** 默认接口格式。 */ api: ProviderApiFormat;
  /** 接口地址。 */ baseUrl: string;
  /** 新输入的密钥。 */ apiKey: string;
  /** 是否显式清除已有密钥。 */ clearApiKey: boolean;
  /** 已有密钥提示。 */ hasApiKey: boolean;
  /** 脱敏密钥提示。 */ apiKeyHint?: string;
  /** 静态模型列表。 */ models: ProviderModelConfig[];
  /** 已发现模型的覆盖配置。 */ modelOverrides: Record<string, ProviderModelOverride>;
  /** 缓存中已发现的模型。 */ cachedModels: ProviderSummary['cachedModels'];
}

function fromSummary(item: ProviderSummary): DraftProvider {
  return {
    originalId: item.id,
    id: item.id,
    api: asFormat(item.api),
    baseUrl: item.baseUrl ?? '',
    apiKey: '',
    clearApiKey: false,
    hasApiKey: item.hasApiKey,
    apiKeyHint: item.apiKeyHint,
    models: item.models.map(m => ({ ...m, ...(m.thinking ? { thinking: { ...m.thinking, efforts: [...m.thinking.efforts] } } : {}) })),
    modelOverrides: Object.fromEntries(
      Object.entries(item.modelOverrides).map(([key, value]) => [
        key,
        { ...value, ...(value.thinking ? { thinking: { ...value.thinking, efforts: [...value.thinking.efforts] } } : {}) },
      ]),
    ),
    cachedModels: item.cachedModels,
  };
}

function emptyDraft(): DraftProvider {
  return {
    id: '',
    api: 'openai-completions',
    baseUrl: '',
    apiKey: '',
    clearApiKey: false,
    hasApiKey: false,
    models: [{ id: '', name: '', reasoning: true }],
    modelOverrides: {},
    cachedModels: [],
  };
}

function toModelConfig(m: DiscoveredProviderModel): ProviderModelConfig {
  return {
    id: m.id,
    ...(m.name && m.name !== m.id ? { name: m.name } : {}),
    reasoning: m.reasoning,
    ...(m.reasoning && m.thinking ? { thinking: { ...m.thinking, efforts: [...m.thinking.efforts] } } : {}),
    ...(m.contextWindow ? { contextWindow: m.contextWindow } : {}),
    ...(m.maxTokens ? { maxTokens: m.maxTokens } : {}),
    ...(m.input ? { input: [...m.input] } : {}),
  };
}

interface CustomProviderSettingsProps {
  /** 保存配置成功后回调，用于返回供应商列表页并展示提示。 */ onSaved?(message: string): void;
  /** 删除供应商后回调，通知外层刷新供应商目录。 */ onChanged?(): void;
  /** 写盘进行态变化时通知外层阻止中途返回。 */ onBusyChange?(busy: boolean): void;
}

/** 渲染供应商标签栏与自定义配置表单。 */
export function CustomProviderSettings({ onSaved, onChanged, onBusyChange }: CustomProviderSettingsProps) {
  const client = useWorkbench(state => state.client);
  const applyModels = useWorkbench(state => state.applyModels);
  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<DraftProvider>(emptyDraft);
  const [saving, setSaving] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [fetched, setFetched] = useState<DiscoveredProviderModel[]>([]);
  const [selectedFetch, setSelectedFetch] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [status, setStatus] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    void client.customProviders.list().then(list => {
      if (!active) return;
      setProviders(list);
      setDraft(list[0] ? fromSummary(list[0]) : emptyDraft());
      setLoading(false);
    }).catch(err => {
      if (!active) return;
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : '读取供应商失败' });
      setLoading(false);
    });
    return () => { active = false; };
  }, [client]);

  function selectProvider(item: ProviderSummary) {
    setDraft(fromSummary(item));
    setFetched([]);
    setSelectedFetch(new Set());
    setConfirmDelete(false);
    setStatus(null);
  }

  function startNew() {
    setDraft(emptyDraft());
    setFetched([]);
    setSelectedFetch(new Set());
    setConfirmDelete(false);
    setStatus(null);
  }

  async function onFetchModels() {
    setStatus(null);
    setFetching(true);
    try {
      const list = await client.customProviders.fetchModels({
        providerId: draft.originalId,
        api: draft.api,
        baseUrl: draft.baseUrl,
        apiKey: draft.apiKey.trim() || undefined,
      });
      setFetched(list);
      const existing = new Set(draft.models.map(m => m.id.trim()).filter(Boolean));
      setSelectedFetch(new Set(list.filter(m => !existing.has(m.id)).map(m => m.id)));
      if (list.length === 0) setStatus({ kind: 'error', text: '上游未返回任何可用模型' });
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : '拉取模型失败' });
    } finally {
      setFetching(false);
    }
  }

  function importFetched() {
    const selectedById = new Map(fetched.filter(m => selectedFetch.has(m.id)).map(m => [m.id, m]));
    const seen = new Set<string>();
    const updatedExisting = draft.models
      .filter(m => m.id.trim() !== '')
      .map(m => {
        const id = m.id.trim();
        seen.add(id);
        const remote = selectedById.get(id);
        return remote ? mergeFetchedModelIntoConfig(m, remote) : m;
      });
    const additions = fetched.filter(m => selectedFetch.has(m.id) && !seen.has(m.id)).map(toModelConfig);
    setDraft({ ...draft, models: [...updatedExisting, ...additions] });
    setFetched([]);
    setSelectedFetch(new Set());
  }

  function syncExistingMetadata() {
    const fetchedById = new Map(fetched.map(m => [m.id, m]));
    let synced = 0;
    const nextModels = draft.models.map(model => {
      const remote = fetchedById.get(model.id.trim());
      if (!remote) return model;
      synced += 1;
      return mergeFetchedModelIntoConfig(model, remote);
    });
    setDraft({ ...draft, models: nextModels });
    setStatus({ kind: 'ok', text: `已同步 ${synced} 个已有模型的上下文与思考等级` });
  }

  async function onSave() {
    setStatus(null);
    setSaving(true);
    onBusyChange?.(true);
    try {
      const res = await client.customProviders.save({
        id: draft.id,
        originalId: draft.originalId,
        api: draft.api,
        baseUrl: draft.baseUrl,
        apiKey: draft.apiKey.trim() || undefined,
        clearApiKey: draft.clearApiKey || undefined,
        models: draft.models.filter(m => m.id.trim() !== ''),
        modelOverrides: draft.modelOverrides,
      });
      setProviders(res.providers);
      applyModels(res.models);
      const saved = res.providers.find(p => p.id === draft.id.trim());
      if (saved) setDraft(fromSummary(saved));
      setConfirmDelete(false);
      setStatus({ kind: 'ok', text: '已保存供应商配置' });
      onBusyChange?.(false);
      onSaved?.('已保存供应商配置');
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : '保存供应商失败' });
    } finally {
      onBusyChange?.(false);
      setSaving(false);
    }
  }

  async function onRemove() {
    if (!draft.originalId) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setStatus(null);
    setSaving(true);
    onBusyChange?.(true);
    try {
      const res = await client.customProviders.remove(draft.originalId);
      setProviders(res.providers);
      applyModels(res.models);
      setDraft(res.providers[0] ? fromSummary(res.providers[0]) : emptyDraft());
      setConfirmDelete(false);
      setStatus({ kind: 'ok', text: '已删除供应商' });
      onChanged?.();
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : '删除供应商失败' });
    } finally {
      onBusyChange?.(false);
      setSaving(false);
    }
  }

  if (loading) return <LoadingState variant="panel" className={S.CP_MUTED} label="正在读取供应商配置…" />;

  const existingIds = new Set(draft.models.map(m => m.id.trim()).filter(Boolean));

  return <div className={S.CP_PANEL} data-custom-provider-panel data-settings-write-pending={saving ? '' : undefined}>
    <div className={S.CP_TABS} role="tablist" aria-label="已配置供应商">
      {providers.map(item => <button key={item.id} type="button" role="tab"
        aria-selected={draft.originalId === item.id}
        className={S.cpTabClass(draft.originalId === item.id)}
        onClick={() => selectProvider(item)}>
        <span className="custom-provider-tab-id">{item.id}</span>
        <span className={S.CP_TAB_META}>{formatLabel(item.api)}</span>
      </button>)}
      <button type="button" className={S.cpTabClass(!draft.originalId, true)} onClick={startNew}>
        <Plus size={14} />新增供应商
      </button>
    </div>

    <div className={S.CP_FORM}>
      <div className={S.CP_GRID}>
        <label className={S.CP_FIELD}>
          <span>供应商标识</span>
          <input className={S.CP_FIELD_INPUT} type="text" value={draft.id} disabled={Boolean(draft.originalId)} placeholder="例如 custom-openai"
            onChange={e => setDraft({ ...draft, id: e.currentTarget.value })} />
        </label>
        <label className={S.CP_FIELD}>
          <span>Base URL</span>
          <input className={S.CP_FIELD_INPUT} type="url" value={draft.baseUrl} placeholder="https://api.openai.com/v1"
            onChange={e => setDraft({ ...draft, baseUrl: e.currentTarget.value })} />
        </label>
      </div>

      <div className={S.CP_FIELD}>
        <span>接口格式</span>
        <div className={S.CP_FORMATS} role="radiogroup" aria-label="接口格式">
          {API_FORMATS.map(option => <label key={option.value} className={S.cpFormatOptionClass(draft.api === option.value)}>
            <input className={S.CP_FORMAT_RADIO} type="radio" name="provider-api" value={option.value} checked={draft.api === option.value}
              onChange={() => setDraft({ ...draft, api: option.value })} />
            <span>{option.label}</span>
          </label>)}
        </div>
      </div>

      <div className={S.CP_FIELD}>
        <span>API Key</span>
        <div className={S.CP_KEY_ROW}>
          <input className={S.CP_KEY_INPUT} type="password" value={draft.apiKey} autoComplete="off"
            placeholder={draft.hasApiKey && !draft.clearApiKey ? `已配置（${draft.apiKeyHint ?? '••••'}），留空保持不变` : '输入 API Key'}
            onChange={e => setDraft({ ...draft, apiKey: e.currentTarget.value, clearApiKey: false })} />
          {draft.hasApiKey && !draft.clearApiKey && <button type="button" className={S.CP_BTN}
            onClick={() => setDraft({ ...draft, apiKey: '', clearApiKey: true })}>清除密钥</button>}
        </div>
      </div>

      <div className={S.CP_SECTION_HEAD}>
        <span>模型列表（上下文与思考等级）</span>
        <div className={S.CP_SECTION_ACTIONS}>
          <button type="button" className={S.CP_BTN} disabled={fetching || !draft.baseUrl.trim()} onClick={onFetchModels}>
            <RefreshCw size={13} className={fetching ? S.CP_SPIN : undefined} />
            {fetching ? '拉取中…' : '拉取模型列表'}
          </button>
          <button type="button" className={S.CP_BTN}
            onClick={() => setDraft({ ...draft, models: [...draft.models, { id: '', name: '', reasoning: true }] })}>
            <Plus size={13} />添加模型
          </button>
        </div>
      </div>

      {fetched.length > 0 && <FetchedModelsPanel
        fetched={fetched}
        selected={selectedFetch}
        existingIds={existingIds}
        onToggle={(id, checked) => {
          const next = new Set(selectedFetch);
          if (checked) next.add(id);
          else next.delete(id);
          setSelectedFetch(next);
        }}
        onImport={importFetched}
        onSyncExisting={syncExistingMetadata}
      />}

      <div className={S.CP_MODELS}>
        {draft.models.length === 0 ? <p className={S.CP_MUTED}>暂无静态配置模型，可点击「添加模型」或「拉取模型列表」。</p>
          : draft.models.map((model, index) => <CustomProviderModelCard key={index} model={model}
            onChange={next => {
              const models = [...draft.models];
              models[index] = next;
              setDraft({ ...draft, models });
            }}
            onRemove={() => setDraft({ ...draft, models: draft.models.filter((_, i) => i !== index) })} />)}
      </div>

      {draft.cachedModels.length > 0 && <>
        <div className={S.CP_SECTION_HEAD}><span>已发现模型覆盖（上下文 / 思考等级 / 格式）</span></div>
        <div className={S.CP_MODELS}>
          {draft.cachedModels.map(cached => <CachedModelOverrideCard key={cached.id} cached={cached}
            override={draft.modelOverrides[cached.id] ?? {}}
            onChange={nextOverride => setDraft({ ...draft, modelOverrides: { ...draft.modelOverrides, [cached.id]: nextOverride } })} />)}
        </div>
      </>}

      {status && <p className={S.cpStatusClass(status.kind)} role="status">
        {status.kind === 'ok' && <Check size={14} />}{status.text}
      </p>}

      <div className={S.CP_FOOTER}>
        <button type="button" className={S.CP_BTN_PRIMARY} disabled={saving} onClick={onSave}>
          {saving ? '保存中…' : '保存配置'}
        </button>
        {draft.originalId && <button type="button" className={S.CP_BTN_DANGER} disabled={saving} onClick={onRemove}>
          {confirmDelete ? '确认删除该供应商' : '删除供应商'}
        </button>}
      </div>
    </div>
  </div>;
}
