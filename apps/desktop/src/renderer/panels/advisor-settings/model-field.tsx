/** 顾问模型直接使用原生表达式；思考档只列所选模型实际支持的档位。 */
import { ChevronDown, RotateCcw } from 'lucide-react';
import { useId, useState } from 'react';
import type { AgentSettingsSnapshot } from '@omp-bot/protocol';
import { effortChoices, effortLabels, resolvedModel, splitSelector } from '../agent-settings/catalog-data';
import * as E from '../agent-settings/editor.styles';
import { catalogModelOptions, ModelOptions } from '../agent-settings/model-options';
import { AGENT_PICK_BTN } from '../agent-settings/styles';
import { AdvisorDialog } from './dialog';
import * as S from './styles';

type ModelData = AgentSettingsSnapshot | undefined;

/** 模型或显式角色保持原值，默认角色仅从宿主目录读取。 */
export function AdvisorModelField({ value, data, change }: {
  /** 原始顾问模型选择器。 */ value?: string;
  /** 同作用域的真实模型目录。 */ data: ModelData;
  /** 把选择交回本层草稿。 */ change(value?: string): void;
}) {
  const [open, setOpen] = useState(false);
  const { base, effort } = data ? splitSelector(value, data) : { base: value ?? '', effort: undefined };
  const role = (base || '@advisor').startsWith('@') ? data?.roles.find(role => `@${role.id}` === (base || '@advisor')) : undefined;
  const model = data && resolvedModel(role?.resolved ?? base, data);
  const choices = model ? effortChoices(model) : [];
  if (effort && !choices.includes(effort)) choices.unshift(effort);

  return <>
    <div className={S.CONTROL_PAIR}>
      <div className={E.AGENT_EDITOR_FIELD_LABEL}>
        <span>模型</span>
        <button type="button" className={AGENT_PICK_BTN} aria-label="选择顾问模型" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <span>{base || '默认 @advisor'}</span><ChevronDown size={15} />
        </button>
      </div>
      <label className={E.AGENT_EDITOR_FIELD_LABEL}>思考档
        <select className={E.AGENT_EDITOR_INPUT} value={effort ?? ''} disabled={!choices.length} onChange={event => {
          const level = event.currentTarget.value;
          change(level ? `${base || '@advisor'}:${level}` : base || undefined);
        }}>
          <option value="">沿用模型默认档位</option>
          {choices.map(level => <option key={level} value={level}>{effortLabels[level] ?? level}</option>)}
        </select>
      </label>
      {(!base && role?.resolved || !choices.length) && <p className={S.CONTROL_HINT}>
        {!base && role?.resolved ? `默认角色当前解析为 ${role.resolved}。` : null}
        {!choices.length ? model ? '当前模型没有可选的思考档。' : '未能解析当前模型，无法列出思考档。' : null}
      </p>}
    </div>
    {open && <AdvisorModelPicker value={value} base={base} data={data} close={() => setOpen(false)} choose={next => {
      change(next);
      setOpen(false);
    }} />}
  </>;
}

function AdvisorModelPicker({ value, base, data, close, choose }: {
  /** 含思考档的原始选择。 */ value?: string;
  /** 用来在目录中高亮的模型。 */ base: string;
  /** 与模型角色一致的原生目录。 */ data: ModelData;
  /** 回到顾问详情。 */ close(): void;
  /** 只写名册草稿。 */ choose(value?: string): void;
}) {
  const name = useId();
  const [entries] = useState(() => [{ value: '', title: '默认 @advisor', note: '沿用角色绑定', mark: <RotateCcw size={17} /> },
    ...catalogModelOptions(data?.models)]);
  const [picked, pick] = useState<string | undefined>(() => entries.some(entry => entry.value === base) ? base : undefined);
  const [expression, setExpression] = useState(value ?? '');
  const next = picked === undefined ? expression.trim() : picked !== base ? picked : value;
  return <AdvisorDialog title="选择顾问模型" description="只修改这位顾问，不修改 @advisor 角色绑定。" close={close}>
    <form className={S.DIALOG_FORM} onSubmit={event => {
      event.preventDefault();
      if (picked !== undefined || next) choose(next || undefined);
    }}>
      <div className={E.AGENT_MODEL_PICKER_BODY}>
        <ModelOptions entries={entries} value={picked} choose={pick} name={name} />
        <div className={E.AGENT_MODEL_EXPRESSION}>
          <label className={E.AGENT_MODEL_EXPRESSION_LABEL}><input className={E.AGENT_EDITOR_RADIO} type="radio" name={name}
            checked={picked === undefined} onChange={() => pick(undefined)} />输入模型选择表达式</label>
          <input className={E.AGENT_EDITOR_INPUT} type="text" aria-label="模型选择表达式" value={expression} autoComplete="off" spellCheck={false}
            placeholder="供应商/模型或 @advisor" onChange={event => { setExpression(event.currentTarget.value); pick(undefined); }} />
        </div>
      </div>
      <footer className={E.AGENT_EDITOR_ACTIONS}>
        <button type="button" className={E.AGENT_EDITOR_BTN} data-agent-cancel onClick={close}>取消</button>
        <button type="submit" className={E.AGENT_EDITOR_BTN_PRIMARY} disabled={picked === undefined && !next}>选用模型</button>
      </footer>
    </form>
  </AdvisorDialog>;
}
