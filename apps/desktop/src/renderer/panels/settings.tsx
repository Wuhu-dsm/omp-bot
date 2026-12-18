/** 工作台偏好面板：导航与检索留在本地，偏好始终由工作台状态控制。 */
import { ArrowUp, Check, ChevronRight, CircleAlert, Folder, Pi, Search, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { DEFAULT_BACKGROUND_THEME } from '../../shared/desktop';
import { cn } from '../lib/cn';
import type { Preferences, Setting } from '../model';
import { withViewTransition } from '../lib/view-transition';
import { useWorkbench } from '../store';
import { BackgroundPicker } from './background-picker';
import { ComputerControl } from './computer-settings';
import { ProviderSettings } from './provider-settings';
import type { ProviderSettingsHandle } from './provider-directory';
import { bindings, findSettings, preferences, settingsDestination, settingsPages } from './settings-catalog';
import type { PreferenceKey, SettingsGroup, SettingsPage } from './settings-catalog';
import {
  SETTINGS_BINDING_CLASS,
  SETTINGS_BRAND_CLASS,
  SETTINGS_CAPTION_CLASS,
  SETTINGS_CARD_CLASS,
  SETTINGS_CATEGORIES_CLASS,
  SETTINGS_CATEGORIES_HEADING_CLASS,
  SETTINGS_CATEGORY_BTN_CLASS,
  SETTINGS_CHOICE_INPUT_CLASS,
  SETTINGS_CLOSE_CLASS,
  SETTINGS_CONTENT_CLASS,
  SETTINGS_DEMO_BUBBLE_CLASS,
  SETTINGS_DEMO_CHAT_CLASS,
  SETTINGS_DEMO_CLASS,
  SETTINGS_DEMO_INPUT_CLASS,
  SETTINGS_DEMO_NAV_ACTIVE_CLASS,
  SETTINGS_DEMO_NAV_BRAND_CLASS,
  SETTINGS_DEMO_NAV_CLASS,
  SETTINGS_DEMO_NAV_DOT_CLASS,
  SETTINGS_DEMO_NAV_ITEM_CLASS,
  SETTINGS_DEMO_NAV_LABEL_CLASS,
  SETTINGS_DEMO_SEND_ICON_CLASS,
  SETTINGS_GROUP_CLASS,
  SETTINGS_GROUP_HEADING_CLASS,
  SETTINGS_ITEMS_CLASS,
  SETTINGS_KBD_CLASS,
  SETTINGS_KEYS_CLASS,
  SETTINGS_LINK_CLASS,
  SETTINGS_MAIN_CLASS,
  SETTINGS_MINI_BAR_CLASS,
  SETTINGS_MINI_BUBBLE_CLASS,
  SETTINGS_MINI_CHAT_CLASS,
  SETTINGS_MINI_CLASS,
  SETTINGS_MINI_INPUT_CLASS,
  SETTINGS_MINI_NAV_CLASS,
  SETTINGS_MINI_SEND_ICON_CLASS,
  SETTINGS_PANEL_CLASS,
  SETTINGS_RESET_CLASS,
  SETTINGS_ROW_CLASS,
  SETTINGS_ROW_HINT_CLASS,
  SETTINGS_SCROLL_CLASS,
  SETTINGS_SEARCH_CLASS,
  SETTINGS_SEARCH_CLEAR_CLASS,
  SETTINGS_SEARCH_INPUT_CLASS,
  SETTINGS_SEGMENTS_CLASS,
  SETTINGS_SEGMENT_LABEL_CLASS,
  SETTINGS_SEGMENT_SPAN_CLASS,
  SETTINGS_SIDEBAR_CLASS,
  SETTINGS_SUMMARY_CLASS,
  SETTINGS_THEMES_CLASS,
  SETTINGS_THEMES_LABEL_CLASS,
  SETTINGS_TICK_CLASS,
  SETTINGS_TITLE_CLASS,
  SETTINGS_WARNING_CLASS,
} from './settings.styles';
import { UsageStatsPanel } from './usage-stats';

function Miniature({ theme }: { /** 缩略图独立配色。 */ theme: Preferences['theme'] }) {
  return <span className={SETTINGS_MINI_CLASS} data-theme={theme} aria-hidden="true">
    <span className={SETTINGS_MINI_NAV_CLASS}>
      <Pi size={13} />
      <i className={SETTINGS_MINI_BAR_CLASS} />
      <i className={cn(SETTINGS_MINI_BAR_CLASS, 'w-[77%]')} />
      <i className={cn(SETTINGS_MINI_BAR_CLASS, 'w-[88%]')} />
    </span>
    <span className={SETTINGS_MINI_CHAT_CLASS}>
      <b className={SETTINGS_MINI_BUBBLE_CLASS} />
      <i className={cn(SETTINGS_MINI_BAR_CLASS, 'w-[82%]')} />
      <i className={cn(SETTINGS_MINI_BAR_CLASS, 'w-[56%]')} />
      <span className={SETTINGS_MINI_INPUT_CLASS}><ArrowUp size={11} className={SETTINGS_MINI_SEND_ICON_CLASS} /></span>
    </span>
  </span>;
}

function ThemePreview() {
  return <div className={SETTINGS_DEMO_CLASS} role="img" tabIndex={-1} aria-label="当前主题下的侧栏和对话示意">
    <div className={SETTINGS_DEMO_NAV_CLASS} aria-hidden="true">
      <span className={SETTINGS_DEMO_NAV_BRAND_CLASS}><Pi size={16} />omp-bot</span>
      <small className={SETTINGS_DEMO_NAV_LABEL_CLASS}>置顶</small>
      <span className={SETTINGS_DEMO_NAV_ACTIVE_CLASS}><i className={SETTINGS_DEMO_NAV_DOT_CLASS} />工作台主题</span>
      <small className={SETTINGS_DEMO_NAV_LABEL_CLASS}>项目</small>
      <span className={SETTINGS_DEMO_NAV_ITEM_CLASS}><Folder size={14} />工作区</span>
    </div>
    <div className={SETTINGS_DEMO_CHAT_CLASS} aria-hidden="true">
      <span className={SETTINGS_DEMO_BUBBLE_CLASS}>如何快速切换主题？</span>
      <p>点击顶栏的主题按钮，就能在浅色和深色之间切换。</p>
      <div className={SETTINGS_DEMO_INPUT_CLASS}>描述你的任务… <ArrowUp size={20} className={SETTINGS_DEMO_SEND_ICON_CLASS} /></div>
    </div>
  </div>;
}

interface ChoiceProps<K extends PreferenceKey> {
  /** 选项标识，也用作原生单选组名。 */ name: K;
  /** 当前偏好值。 */ value: Preferences[K];
  /** 写入新的选项。 */ pick(value: Preferences[K]): void;
  /** 可选的外观主题卡片渲染方式。 */ card?(option: typeof preferences[K]['choices'][number]): ReactNode;
}

function Choice<K extends PreferenceKey>({ name, value, pick, card }: ChoiceProps<K>) {
  const { choices, hint, label } = preferences[name];
  const radio = <div className={card ? SETTINGS_THEMES_CLASS : SETTINGS_SEGMENTS_CLASS} role="radiogroup"
    aria-label={label} aria-describedby={hint ? `hint-${name}` : undefined}>
    {choices.map(option => <label key={option.value} className={card ? SETTINGS_THEMES_LABEL_CLASS : SETTINGS_SEGMENT_LABEL_CLASS}>
      <input type="radio" className={SETTINGS_CHOICE_INPUT_CLASS} name={name} value={option.value}
        checked={value === option.value} onChange={() => pick(option.value)} />
      {card ? card(option) : <span className={SETTINGS_SEGMENT_SPAN_CLASS}>{option.label}</span>}
    </label>)}
  </div>;
  if (card) return radio;
  return <div className={SETTINGS_ROW_CLASS}>
    <div><span>{label}</span><p className={SETTINGS_ROW_HINT_CLASS} id={`hint-${name}`}>{hint}</p></div>{radio}
  </div>;
}

function SettingsGroups({ groups, navigate }: {
  /** 当前显示的分组。 */ groups: readonly SettingsGroup[];
  /** 导航到指定设置分类。 */ navigate(page: SettingsPage, focusCategory?: boolean): void;
}) {
  const theme = useWorkbench(state => state.prefs.theme);
  const background = useWorkbench(state => state.prefs.background ?? DEFAULT_BACKGROUND_THEME);
  const mode = useWorkbench(state => state.prefs.mode);
  const sendKey = useWorkbench(state => state.prefs.sendKey);
  const computer = useWorkbench(state => state.prefs.computer);
  const prefer = useWorkbench(state => state.prefer);

  function control(item: SettingsGroup['items'][number]) {
    switch (item) {
      case 'theme':
        return <Choice key={item} name={item} value={theme} pick={value => prefer({ theme: value })}
          card={({ value, label, icon: Icon }) => <span className={SETTINGS_CARD_CLASS}>
            <Miniature theme={value} />
            <span className={SETTINGS_CAPTION_CLASS}>{Icon && <Icon size={17} />}{label}
              <span className={SETTINGS_TICK_CLASS}><Check size={13} /></span>
            </span>
          </span>} />;
      case 'background':
        return <BackgroundPicker key={item} value={background} theme={theme} pick={value => prefer({ background: value })} />;
      case 'mode':
        return <Choice key={item} name={item} value={mode} pick={value => prefer({ mode: value })} />;
      case 'sendKey':
        return <Choice key={item} name={item} value={sendKey} pick={value => prefer({ sendKey: value })} />;
      case 'computerAccess':
      case 'computerTakeover':
        return <ComputerControl key={item} item={item} computer={computer} change={value => prefer({ computer: value })} />;
      case 'preview':
        return <ThemePreview key={item} />;
      case 'allKeys':
        return <button key={item} type="button" className={SETTINGS_LINK_CLASS} onClick={() => navigate('shortcuts', true)}>
          查看全部快捷键<ChevronRight size={15} />
        </button>;
      case 'providers':
      case 'modelCatalog':
      case 'usageStats':
        return <button key={item} type="button" className={SETTINGS_LINK_CLASS} onClick={() => navigate(item)}>
          {item === 'providers' ? '管理供应商' : item === 'modelCatalog' ? '浏览模型目录' : '查看用量统计'}<ChevronRight size={15} />
        </button>;
      default: {
        const { label, keys } = bindings[item];
        const caps = keys.startsWith('⌘') ? ['⌘', keys.slice(1)] : keys.split('+');
        return <div key={item} className={SETTINGS_BINDING_CLASS} tabIndex={-1}>
          <span>{label}</span><span className={SETTINGS_KEYS_CLASS}>{caps.map(key => <kbd className={SETTINGS_KBD_CLASS} key={key}>{key}</kbd>)}</span>
        </div>;
      }
    }
  }

  return groups.map(({ label, items }) => <section className={SETTINGS_GROUP_CLASS} key={label}>
    <h3 className={SETTINGS_GROUP_HEADING_CLASS}>{label}</h3>
    <div className={SETTINGS_ITEMS_CLASS}>{items.map(control)}</div>
  </section>);
}

/** 使用稳定表单与原生单选组，主题更新不重建焦点、正文或检索状态。 */
export function SettingsPanel({ setting }: { /** 宿主指定的分类或偏好。 */ setting: Setting }) {
  const show = useWorkbench(state => state.show);
  const saveError = useWorkbench(state => state.saveError);
  const [page, setPage] = useState(() => settingsDestination(setting));
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const panel = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const providers = useRef<ProviderSettingsHandle>(null);
  const composing = useRef(false);
  const category = settingsPages[page];
  const directoryPage = !query && (page === 'providers' || page === 'modelCatalog') ? page : undefined;
  const usagePage = !query && page === 'usageStats';
  const groups = useMemo(() => query ? findSettings(query) : category.groups, [query, category]);
  const count = groups.reduce((sum, group) => sum + group.items.length, 0);

  function locate(name?: PreferenceKey) {
    const target = list.current?.querySelector<HTMLElement>(name ? `input[name="${name}"]:checked`
      : '[role="switch"], input:checked, .settings-binding, .settings-demo, .settings-link, .settings-reset');
    if (!target) return;
    target.focus({ preventScroll: true, focusVisible: true });
    (target.closest('.settings-row, .computer-access, label') ?? target).scrollIntoView({ block: 'nearest' });
  }

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [page, query]);

  useEffect(() => {
    if (setting === 'mode' || setting === 'sendKey' || setting === 'theme' || setting === 'background') locate(setting);
    else panel.current?.focus({ preventScroll: true });
  }, [setting]);

  function clear() {
    setText('');
    setQuery('');
    input.current?.focus();
  }

  function navigate(next: SettingsPage, focusCategory = false) {
    setPage(next);
    setText('');
    setQuery('');
    if (focusCategory) panel.current?.querySelector<HTMLButtonElement>(`[data-page="${next}"]`)?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented) return;
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
      if (event.key === 'Escape') event.preventDefault();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    } else if (event.key === 'Escape' && text) {
      event.preventDefault();
      clear();
    } else if (event.key === 'Escape' && providers.current?.back()) {
      event.preventDefault();
    } else if (event.target === input.current && event.key === 'Enter') {
      event.preventDefault();
      locate();
    }
  }

  return <section className={SETTINGS_PANEL_CLASS} tabIndex={-1} ref={panel} onKeyDown={onKeyDown}>
    <aside className={SETTINGS_SIDEBAR_CLASS}>
      <div className={SETTINGS_SEARCH_CLASS}>
        <Search size={16} />
        <input ref={input} className={SETTINGS_SEARCH_INPUT_CLASS} value={text} placeholder="搜索设置" aria-label="搜索设置"
          autoComplete="off" spellCheck={false}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={event => {
            composing.current = false;
            setText(event.currentTarget.value);
            setQuery(event.currentTarget.value.trim().toLowerCase());
          }} onChange={event => {
            setText(event.currentTarget.value);
            if (!composing.current && !(event.nativeEvent as InputEvent).isComposing) {
              setQuery(event.currentTarget.value.trim().toLowerCase());
            }
          }} />
        <button type="button" className={SETTINGS_SEARCH_CLEAR_CLASS} hidden={!text} aria-label="清除搜索" onClick={clear}><X size={15} /></button>
      </div>
      <nav className={SETTINGS_CATEGORIES_CLASS} aria-label="设置分类">
        <div className={SETTINGS_CATEGORIES_HEADING_CLASS}>设置</div>
        {(Object.keys(settingsPages) as SettingsPage[]).map(id => <button key={id} type="button" className={SETTINGS_CATEGORY_BTN_CLASS}
          data-page={id} aria-current={!query && page === id ? 'page' : undefined} onClick={() => navigate(id)}>
          {settingsPages[id].title}
        </button>)}
        <button type="button" className={SETTINGS_CATEGORY_BTN_CLASS} data-page="models" onClick={() => show('models')}>模型角色</button>
        <button type="button" className={SETTINGS_CATEGORY_BTN_CLASS} data-page="agents" onClick={() => show('agents')}>子代理</button>
      </nav>
      <div className={SETTINGS_BRAND_CLASS}><Pi size={20} />omp-bot</div>
    </aside>
    <div className={SETTINGS_MAIN_CLASS}>
      {!directoryPage && !usagePage && saveError && <div className={SETTINGS_WARNING_CLASS} role="status"><CircleAlert size={16} />{saveError}</div>}
      {directoryPage ? <ProviderSettings page={directoryPage} ref={providers} /> : usagePage ? <UsageStatsPanel /> : <div className={SETTINGS_SCROLL_CLASS} ref={scroll}>
        <div className={SETTINGS_CONTENT_CLASS}>
          <header>
            <h2 className={SETTINGS_TITLE_CLASS}>{query ? '搜索结果' : category.title}</h2>
            <p className={SETTINGS_SUMMARY_CLASS} aria-live="polite">{!query ? category.summary : count ? `找到 ${count} 项相关设置` : '没有匹配的设置，试试其他关键词。'}</p>
          </header>
          <div className="settings-groups" ref={list}>
            {count ? <SettingsGroups groups={groups} navigate={navigate} />
              : <button type="button" className={SETTINGS_RESET_CLASS} onClick={clear}>清除搜索</button>}
          </div>
        </div>
      </div>}
    </div>
    <button type="button" className={SETTINGS_CLOSE_CLASS} aria-label="关闭设置" title="关闭设置"
      onClick={() => withViewTransition(() => show())}><X size={21} /></button>
  </section>;
}
