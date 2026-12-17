/** 设置弹窗中的供应商配置界面：支持新增自定义供应商、编辑已有供应商、拉取模型与配置思考开关。 */
import { Check, Download, Plus, RefreshCw, Trash2 } from 'lucide-react';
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
import './custom-providers.css';

const API_FORMATS: readonly { value: ProviderApiFormat; label: string }[] = [
  { value: 'openai-responses', label: 'OpenAI Responses' },
  { value: 'openai-completions', label: 'OpenAI Completions' },
  { value: 'anthropic-messages', label: 'Claude' },
];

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
    models: item.models.map(m => ({ ...m })),
    modelOverrides: { ...item.modelOverrides },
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

interface CustomProviderSettingsProps {
  /** 保存配置成功后回调，用于返回供应商列表页并展示提示。 */ onSaved?(message: string): void;
  /** 删除供应商后回调，通知外层刷新供应商目录。 */ onChanged?(): void;
  /** 写盘进行态变化时通知外层阻止中途返回。 */ onBusyChange?(busy: boolean): void;
}

/** 渲染供应商标签栏与首版自定义配置表单。 */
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
      const existing = new Set(draft.models.map(m => m.id));
      setSelectedFetch(new Set(list.filter(m => !existing.has(m.id)).map(m => m.id)));
      if (list.length === 0) setStatus({ kind: 'error', text: '上游未返回任何可用模型' });
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : '拉取模型失败' });
    } finally {
      setFetching(false);
    }
  }

  function importFetched() {
    const existing = new Set(draft.models.map(m => m.id.trim()).filter(Boolean));
    const additions: ProviderModelConfig[] = fetched
      .filter(m => selectedFetch.has(m.id) && !existing.has(m.id))
      .map(m => ({
        id: m.id,
        ...(m.name && m.name !== m.id ? { name: m.name } : {}),
        reasoning: m.reasoning,
        ...(m.contextWindow ? { contextWindow: m.contextWindow } : {}),
      }));
    const cleaned = draft.models.filter(m => m.id.trim() !== '');
    setDraft({ ...draft, models: [...cleaned, ...additions] });
    setFetched([]);
    setSelectedFetch(new Set());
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

  if (loading) return <LoadingState variant="panel" className="custom-provider-muted" label="正在读取供应商配置…" />;

  return <div className="custom-provider-panel" data-custom-provider-panel data-settings-write-pending={saving ? '' : undefined}>
    <div className="custom-provider-tabs" role="tablist" aria-label="已配置供应商">
      {providers.map(item => <button key={item.id} type="button" role="tab"
        aria-selected={draft.originalId === item.id}
        className={`custom-provider-tab${draft.originalId === item.id ? ' is-active' : ''}`}
        onClick={() => selectProvider(item)}>
        <span className="custom-provider-tab-id">{item.id}</span>
        <span className="custom-provider-tab-meta">{formatLabel(item.api)}</span>
      </button>)}
      <button type="button" className={`custom-provider-tab is-new${!draft.originalId ? ' is-active' : ''}`} onClick={startNew}>
        <Plus size={14} />新增供应商
      </button>
    </div>

    <div className="custom-provider-form">
      <div className="custom-provider-grid">
        <label className="custom-provider-field">
          <span>供应商标识</span>
          <input type="text" value={draft.id} disabled={Boolean(draft.originalId)} placeholder="例如 custom-openai"
            onChange={e => setDraft({ ...draft, id: e.currentTarget.value })} />
        </label>
        <label className="custom-provider-field">
          <span>Base URL</span>
          <input type="url" value={draft.baseUrl} placeholder="https://api.openai.com/v1"
            onChange={e => setDraft({ ...draft, baseUrl: e.currentTarget.value })} />
        </label>
      </div>

      <div className="custom-provider-field">
        <span>接口格式</span>
        <div className="custom-provider-formats" role="radiogroup" aria-label="接口格式">
          {API_FORMATS.map(option => <label key={option.value} className={draft.api === option.value ? 'is-selected' : undefined}>
            <input type="radio" name="provider-api" value={option.value} checked={draft.api === option.value}
              onChange={() => setDraft({ ...draft, api: option.value })} />
            <span>{option.label}</span>
          </label>)}
        </div>
      </div>

      <div className="custom-provider-field">
        <span>API Key</span>
        <div className="custom-provider-key-row">
          <input type="password" value={draft.apiKey} autoComplete="off"
            placeholder={draft.hasApiKey && !draft.clearApiKey ? `已配置（${draft.apiKeyHint ?? '••••'}），留空保持不变` : '输入 API Key'}
            onChange={e => setDraft({ ...draft, apiKey: e.currentTarget.value, clearApiKey: false })} />
          {draft.hasApiKey && !draft.clearApiKey && <button type="button" className="custom-provider-btn"
            onClick={() => setDraft({ ...draft, apiKey: '', clearApiKey: true })}>清除密钥</button>}
        </div>
      </div>

      <div className="custom-provider-section-head">
        <span>模型列表</span>
        <div className="custom-provider-section-actions">
          <button type="button" className="custom-provider-btn" disabled={fetching || !draft.baseUrl.trim()} onClick={onFetchModels}>
            <RefreshCw size={13} className={fetching ? 'custom-provider-spin' : undefined} />
            {fetching ? '拉取中…' : '拉取模型列表'}
          </button>
          <button type="button" className="custom-provider-btn"
            onClick={() => setDraft({ ...draft, models: [...draft.models, { id: '', name: '', reasoning: true }] })}>
            <Plus size={13} />添加模型
          </button>
        </div>
      </div>

      {fetched.length > 0 && <div className="custom-provider-fetched">
        <div className="custom-provider-fetched-head">
          <span>拉取到 {fetched.length} 个模型</span>
          <button type="button" className="custom-provider-btn is-primary" disabled={selectedFetch.size === 0} onClick={importFetched}>
            <Download size={13} />导入所选（{selectedFetch.size}）
          </button>
        </div>
        <div className="custom-provider-fetched-list">
          {fetched.map(m => <label key={m.id} className="custom-provider-fetched-item">
            <input type="checkbox" checked={selectedFetch.has(m.id)} onChange={e => {
              const next = new Set(selectedFetch);
              if (e.currentTarget.checked) next.add(m.id);
              else next.delete(m.id);
              setSelectedFetch(next);
            }} />
            <span>{m.id}</span>
          </label>)}
        </div>
      </div>}

      <div className="custom-provider-models">
        {draft.models.length === 0 ? <p className="custom-provider-muted">暂无静态配置模型，可点击「添加模型」或「拉取模型列表」。</p>
          : draft.models.map((model, index) => <div key={index} className="custom-provider-model-row">
            <input type="text" placeholder="模型 ID（必填）" value={model.id}
              onChange={e => {
                const models = [...draft.models];
                models[index] = { ...model, id: e.currentTarget.value };
                setDraft({ ...draft, models });
              }} />
            <input type="text" placeholder="显示名称（可选）" value={model.name ?? ''}
              onChange={e => {
                const models = [...draft.models];
                models[index] = { ...model, name: e.currentTarget.value };
                setDraft({ ...draft, models });
              }} />
            <select aria-label="模型接口格式" value={model.api ?? ''}
              onChange={e => {
                const models = [...draft.models];
                const api = e.currentTarget.value ? (e.currentTarget.value as ProviderApiFormat) : undefined;
                models[index] = { ...model, api };
                setDraft({ ...draft, models });
              }}>
              <option value="">跟随供应商</option>
              {API_FORMATS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
            </select>
            <label className="custom-provider-switch">
              <input type="checkbox" checked={model.reasoning}
                onChange={e => {
                  const models = [...draft.models];
                  models[index] = { ...model, reasoning: e.currentTarget.checked };
                  setDraft({ ...draft, models });
                }} />
              <span>支持思考</span>
            </label>
            <button type="button" className="custom-provider-icon-btn" aria-label="删除模型" title="删除模型"
              onClick={() => setDraft({ ...draft, models: draft.models.filter((_, i) => i !== index) })}>
              <Trash2 size={14} />
            </button>
          </div>)}
      </div>

      {draft.cachedModels.length > 0 && <>
        <div className="custom-provider-section-head"><span>已发现模型覆盖（thinking / 格式）</span></div>
        <div className="custom-provider-models">
          {draft.cachedModels.map(cached => {
            const override = draft.modelOverrides[cached.id] ?? {};
            const reasoning = override.reasoning ?? cached.reasoning;
            return <div key={cached.id} className="custom-provider-model-row is-cached">
              <span className="custom-provider-cached-name" title={cached.id}>{cached.name || cached.id}</span>
              <select aria-label={`${cached.id} 接口格式`} value={override.api ?? ''}
                onChange={e => {
                  const api = e.currentTarget.value ? (e.currentTarget.value as ProviderApiFormat) : undefined;
                  const next = { ...draft.modelOverrides, [cached.id]: { ...override, api } };
                  setDraft({ ...draft, modelOverrides: next });
                }}>
                <option value="">跟随供应商</option>
                {API_FORMATS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
              <label className="custom-provider-switch">
                <input type="checkbox" checked={reasoning}
                  onChange={e => {
                    const next = { ...draft.modelOverrides, [cached.id]: { ...override, reasoning: e.currentTarget.checked } };
                    setDraft({ ...draft, modelOverrides: next });
                  }} />
                <span>支持思考</span>
              </label>
            </div>;
          })}
        </div>
      </>}

      {status && <p className={`custom-provider-status is-${status.kind}`} role="status">
        {status.kind === 'ok' && <Check size={14} />}{status.text}
      </p>}

      <div className="custom-provider-footer">
        <button type="button" className="custom-provider-btn is-primary" disabled={saving} onClick={onSave}>
          {saving ? '保存中…' : '保存配置'}
        </button>
        {draft.originalId && <button type="button" className="custom-provider-btn is-danger" disabled={saving} onClick={onRemove}>
          {confirmDelete ? '确认删除该供应商' : '删除供应商'}
        </button>}
      </div>
    </div>
  </div>;
}
