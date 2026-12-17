/** 只从隔离模板读取字段元数据，然后用 React 重建白名单控件。 */
import { MessageSquare, TriangleAlert } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, ReactNode } from 'react';
import { cn } from '../lib/cn';
import type { Request } from '../model';
import { useWorkbench } from '../store';
import type { Reply } from './controls';
import { secretInput } from './secret-input';
import {
  DK_CARD, DK_CARD_FOOTER, DK_CARD_HEADER, DK_CARD_TITLE, DK_CHECK_BASE, DK_CHECK_INPUT,
  DK_CONTENT, DK_ERROR, DK_FIELD, DK_FIELDS, DK_FIELD_CONTROL, DK_FIELD_LABEL,
  DK_FOOTER_CHECK_INPUT, DK_PRIMARY, DK_SECONDARY,
} from './styles';

type Value = string | boolean;
interface Field {
  /** 字段名，用于表单回复。 */ name: string;
  /** 用户可读名称。 */ label: string;
  /** 安全控件类型。 */ type: 'text' | 'password' | 'textarea' | 'checkbox' | 'select-one';
  /** 是否为必填项。 */ required: boolean;
  /** 输入提示。 */ placeholder?: string;
  /** 初始值。 */ initial: Value;
  /** 选择项原值、显示文本以及只读状态。 */ options?: [value: string, label: string, disabled: boolean][];
}
const drafts = new WeakMap<Request, Record<string, Value>>();

function fieldLabel(element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) {
  const parts: string[] = [];
  for (const label of element.labels ?? []) {
    const content = label.cloneNode(true) as HTMLLabelElement;
    content.querySelectorAll('input, textarea, select, button, script, style, template').forEach((control) => control.remove());
    const text = content.textContent?.trim();
    if (text) parts.push(text);
  }
  return parts.join(' ') || element.getAttribute('aria-label')?.trim() || element.name;
}

function formFields(source: string): Field[] | undefined {
  // 模板内容不连接活动文档；脚本、自定义元素、URL 和样式均不挂载。
  const markup = document.createElement('template');
  markup.innerHTML = source;
  const names = new Set<string>();
  const fields: Field[] = [];
  for (const element of markup.content.querySelectorAll('input, textarea, select')) {
    if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement)) return;
    const { type, name, required, value } = element;
    if (!name || names.has(name) || element.disabled || element.closest('fieldset[disabled]') ||
        !['text', 'textarea', 'checkbox', 'select-one'].includes(type) ||
        element instanceof HTMLInputElement && element.hasAttribute('type') && element.getAttribute('type')?.toLowerCase() !== type) return;
    names.add(name);
    const options: Field['options'] = element instanceof HTMLSelectElement ? [...element.options].map((option) =>
      [option.value, option.label, option.disabled || Boolean(option.closest('optgroup[disabled]'))]) : undefined;
    const placeholder = element instanceof HTMLSelectElement ? undefined : element.placeholder;
    const initial = element instanceof HTMLInputElement && type === 'checkbox' ? element.checked : value;
    fields.push({ type: type as Field['type'], name, label: fieldLabel(element), required, placeholder, initial, options });
  }
  return fields.length ? fields : undefined;
}

interface FieldsProps {
  /** 输入、编辑器或表单请求。 */ request: Request;
  /** 答复等候宿主送达。 */ busy: boolean;
  /** 处理当前选中请求的答复。 */ reply: Reply;
  /** 停驻卡顶部的并发切换与来源栏插槽。 */ headerSlot?: ReactNode;
  /** 字段值发生变化时通知外层标记草稿已编辑。 */ onDirtyChange?(dirty: boolean): void;
}

/** 展示普通输入、秘密输入、多行编辑或安全表单。 */
export function FieldsCard({ request, busy, reply, headerSlot, onDirtyChange }: FieldsProps) {
  const body = request.request;
  const secret = body.method === 'input' && body.meta?.secret === true;
  const title = body.title || (body.method === 'form' ? '填写表单' : body.method === 'editor' ? '编辑回复' : '填写回复');
  const [fields] = useState((): Field[] | undefined => body.method === 'form' ? formFields(body.message ?? '') : [{
    name: 'value', label: '', required: true,
    type: body.method === 'editor' ? 'textarea' : secret ? 'password' : 'text',
    initial: body.method === 'editor' ? (body.message ?? '') : '',
    placeholder: body.method === 'input' ? body.message : undefined,
  }]);
  const [entries, setEntries] = useState(() => drafts.get(request) ?? Object.fromEntries(fields?.map((field) => [field.name, field.initial]) ?? []));
  const [invalid, setInvalid] = useState<number>();
  const password = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const input = password.current;
    return () => { if (input) input.value = ''; };
  }, [request]);
  const update = (name: string, value: Value) => {
    const next = { ...entries, [name]: value };
    drafts.set(request, next);
    setEntries(next);
    setInvalid(undefined);
    onDirtyChange?.(true);
  };
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !fields) return;
    if (secret) {
      const input = password.current!;
      const value = input.value;
      if (!value.trim()) {
        setInvalid(0);
        input.focus();
        return;
      }
      input.value = '';
      reply({ cancelled: false, value }, [{ title, text: '[REDACTED]' }]);
      return;
    }
    const invalidIndex = fields.findIndex((field) => field.required && (typeof entries[field.name] === 'boolean' ?
      !entries[field.name] : !String(entries[field.name] ?? '').trim()) || field.options !== undefined &&
      Boolean(entries[field.name]) && !field.options.some(([value, , disabled]) => value === entries[field.name] && !disabled));
    if (invalidIndex !== -1) {
      setInvalid(invalidIndex);
      event.currentTarget.querySelector<HTMLElement>(`[data-field="${invalidIndex}"]`)?.focus();
      return;
    }
    reply({ cancelled: false, value: body.method === 'form' ? entries : entries.value }, fields.map((field) => {
      const value = entries[field.name];
      const label = field.options?.find(([option]) => option === value)?.[1];
      return { title: field.label || title, text: label ??
        (typeof value === 'boolean' ? value ? '是' : '否' : value || '未作答') };
    }));
  }
  return <form className={DK_CARD} tabIndex={-1} aria-labelledby="dockTitle" aria-busy={busy} autoComplete="off" noValidate
    onSubmit={submit} onKeyDown={(event) => {
      if (event.key === 'Enter' && (event.repeat || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
    }}>
    {headerSlot}
    <header className={DK_CARD_HEADER}><MessageSquare size={17} aria-hidden="true" /><h3 id="dockTitle" className={DK_CARD_TITLE}>{title}</h3></header>
    <div className={DK_CONTENT}>{fields ? <div className={DK_FIELDS}>
      {fields.map((field, index) => {
        const attributes = { 'data-field': index, 'aria-required': field.required, 'aria-invalid': invalid === index || undefined,
          'aria-labelledby': field.label ? undefined : 'dockTitle', disabled: busy };
        const value = entries[field.name];
        if (field.type === 'checkbox') return <label className={cn(DK_CHECK_BASE, 'w-full')} key={field.name}>
          <input {...attributes} className={DK_CHECK_INPUT} type="checkbox" checked={value === true} onChange={(event) => update(field.name, event.currentTarget.checked)} />
          <span>{field.label}</span>
        </label>;
        const text = typeof value === 'string' ? value : '';
        const change = (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
          update(field.name, event.currentTarget.value);
        return <label className={DK_FIELD} key={field.name}>
          {field.label && <span className={DK_FIELD_LABEL}>{field.label}</span>}
          {field.options ? <select {...attributes} className={DK_FIELD_CONTROL} value={text} onChange={change}>
            {field.options.map(([option, label, disabled], i) => <option key={i} value={option} disabled={disabled}>{label}</option>)}
          </select> : field.type === 'textarea' ?
            <textarea {...attributes} className={DK_FIELD_CONTROL} rows={3} spellCheck={false} value={text} placeholder={field.placeholder} onChange={change} /> :
            field.type === 'password' ? <input {...attributes} {...secretInput} className={DK_FIELD_CONTROL} ref={password}
              placeholder={field.placeholder} onChange={() => setInvalid(undefined)} /> :
              <input {...attributes} className={DK_FIELD_CONTROL} type="text" value={text} placeholder={field.placeholder} onChange={change} />}
        </label>;
      })}
    </div> : <p>此表单含有暂不支持的字段，无法提交。</p>}</div>
    <footer className={DK_CARD_FOOTER}>
      <span className={DK_ERROR} role="alert">{invalid !== undefined && `请填写或选择${fields?.[invalid]?.label || '回复内容'}`}</span>
      <button type="button" className={DK_SECONDARY} data-decline disabled={busy} onClick={(event) => {
        if (event.detail >= 2) return;
        if (password.current) password.current.value = '';
        reply({ cancelled: true }, [{ title, text: '已取消' }]);
      }}>取消</button>
      <button type="submit" className={DK_PRIMARY} disabled={busy || !fields} onClick={ignoreDouble}>提交</button>
    </footer>
  </form>;
}

function ignoreDouble(event: { /** 点击次数。 */ detail: number; /** 阻止表单的默认提交。 */ preventDefault(): void }) {
  if (event.detail > 1) event.preventDefault();
}

/** 普通断连可重连，未知结果必须由用户先核对。 */
export function Protection({ blocked }: { /** 会话写保护类型。 */ blocked: 'unknown' | 'offline' }) {
  const unknown = blocked === 'unknown';
  const [checked, check] = useState(false);
  return <form className={DK_CARD} aria-labelledby="dockTitle" onSubmit={(event) => {
    event.preventDefault();
    if (!unknown || checked) useWorkbench.getState().reconnect();
  }} onKeyDown={(event) => {
    if (event.key === 'Enter' && (event.repeat || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
  }}>
    <header className={DK_CARD_HEADER}><TriangleAlert size={17} aria-hidden="true" />
      <h3 id="dockTitle" className={DK_CARD_TITLE}>{unknown ? '执行结果未知，已暂停发送' : '会话连接已断开'}</h3></header>
    <div className={DK_CONTENT}><p>{unknown ? '连接中断，命令可能已执行。请先核对本地结果，避免重复操作。' :
      '草稿与待发消息已保留。重新连接后可手动继续发送。'}</p></div>
    <footer className={DK_CARD_FOOTER}>
      {unknown && <label className={cn(DK_CHECK_BASE, 'mr-auto')}><input className={DK_FOOTER_CHECK_INPUT} type="checkbox" checked={checked}
        onChange={(event) => check(event.currentTarget.checked)} />我已核对执行结果</label>}
      <button type="submit" className={DK_PRIMARY} onClick={ignoreDouble} disabled={unknown && !checked}>
        {unknown ? '解除保护' : '重新连接'}
      </button>
    </footer>
  </form>;
}
