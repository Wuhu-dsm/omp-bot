/** 先读取真实目录，再挂载一次工作台。切换主题或弹层不替换输入节点。 */
import './styles/tailwind.css';
import { useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Shell } from './shell';
import { Composer } from './composer';
import { Dock } from './dock';
import { Panels } from './panels';
import { ChatStream } from './stream';
import { SystemUI } from './components/ui';
import { DEFAULT_BACKGROUND_THEME } from '../shared/desktop';
import { cn } from './lib/cn';
import { useWorkbench, boot } from './store';
import { SubagentWorkspace } from './subagents/workspace';
import { PauseNoticeBar } from './workflow/pause-bar';
import { FileLinkSession } from './components/markdown/file-links';

const CHAT_LAYOUT_CLASS = cn(
  'm2-chat-layout flex flex-col flex-1 min-w-0 h-full min-h-0 bg-transparent font-sans font-normal text-[14px] leading-[1.55] tabular-nums',
  '[text-rendering:geometricPrecision] antialiased',
  '[--dk-subtle:color-mix(in_srgb,var(--ink-secondary)_76%,var(--ink-muted))]',
  '[--dk-accent:color-mix(in_srgb,var(--prism-violet)_70%,var(--ink-primary))]',
  '[--dk-edge:color-mix(in_srgb,var(--ink-primary)_12%,transparent)]',
  '[--dk-pad:clamp(12px,3vw,32px)] max-[850px]:[--dk-pad:14px] max-[550px]:[--dk-pad:10px]',
  '[--dk-shadow:0_1px_2px_rgba(20,24,35,0.05),0_8px_24px_-10px_rgba(20,24,35,0.09)]',
  'dark:[--dk-shadow:0_3px_18px_-6px_rgba(0,0,0,0.32)]',
  '[--dk-panel:var(--surface-popover)] [--dk-face:var(--font-sans)]',
  'dark:[background:linear-gradient(90deg,rgba(7,7,8,0.28),rgba(7,7,8,0.14)_48%,transparent_78%)]',
  'light:[background:linear-gradient(90deg,rgba(255,255,255,0.66),rgba(255,255,255,0.34)_52%,transparent_82%)]',
  '[html[data-bg]_&]:[background:linear-gradient(90deg,var(--theme-veil-0),var(--theme-veil-1)_50%,transparent_82%)]',
  '[&_[hidden]]:hidden',
);

const COMPOSER_ZONE_CLASS = 'm2-composer-zone min-h-0 pt-0 px-[var(--dk-pad)] pb-[14px] [@media(max-height:660px)]:pb-[9px]';

const COMPOSER_CENTER_CLASS = cn(
  'm2-composer-center w-full max-w-[var(--cp-width)] mx-auto flex flex-col',
  'max-h-[max(185px,calc(100dvh-78px-clamp(62px,21vh,222px)))]',
  '[@media(max-height:660px)]:has-[.cp-files:not(:empty)]:max-h-[calc(100dvh-143px)]',
  '[@media(max-height:510px)]:max-h-[calc(100dvh-123px)]',
  '[@media(max-height:510px)]:has-[.cp-files:not(:empty)]:max-h-[calc(100dvh-123px)]',
);

const COMPOSER_SLOT_CLASS = 'cp-slot flex-none w-full max-w-[var(--cp-width)] [container-name:draft] [container-type:inline-size]';

const DESKTOP_ERROR_CLASS = 'desktop-error text-status-error text-[length:var(--text-sm)] my-2 mx-auto';

function Stage() {
  const chat = useWorkbench(s => s.chats.find(item => item.id === s.active));
  if (!chat) return <Composer />;
  return <FileLinkSession key={chat.id} chat={chat}>
    <SubagentWorkspace chat={chat}>
      <div className={CHAT_LAYOUT_CLASS}>
        <PauseNoticeBar chat={chat} />
        <ChatStream chat={chat} />
        <div className={COMPOSER_ZONE_CLASS}><div className={COMPOSER_CENTER_CLASS}>
          <Dock chat={chat} />
          <div className={COMPOSER_SLOT_CLASS} id="draftSlot"><Composer /></div>
        </div></div>
      </div>
    </SubagentWorkspace>
  </FileLinkSession>;
}

function WorkbenchWindow() {
  const theme = useWorkbench(s => s.prefs.theme);
  const background = useWorkbench(s => s.prefs.background ?? DEFAULT_BACKGROUND_THEME);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.bg = background;
  }, [background, theme]);
  return <SystemUI theme={theme}>
    <Shell><Stage /></Shell>
    <Panels />
  </SystemUI>;
}

const root = createRoot(document.getElementById('root')!);
boot(window.ompDesktop).then(() => root.render(<WorkbenchWindow />), error => {
  root.render(<p role="alert" className={DESKTOP_ERROR_CLASS}>无法读取工作台：{error.message}</p>);
});
