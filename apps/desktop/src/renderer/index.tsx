/** 先读取真实目录，再挂载一次工作台。切换主题或弹层不替换输入节点。 */
import './styles/workbench.css';
import { useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Shell } from './shell';
import { Composer } from './composer';
import { Dock } from './dock';
import { Panels } from './panels';
import { ChatStream, FilePreview } from './stream';
import { SystemUI } from './components/ui';
import { DEFAULT_BACKGROUND_THEME } from '../shared/desktop';
import { useWorkbench, boot } from './store';
import { SubagentWorkspace } from './subagents/workspace';
import { PauseNoticeBar } from './workflow/pause-bar';

function Stage() {
  const chat = useWorkbench(s => s.chats.find(item => item.id === s.active));
  if (!chat) return <Composer />;
  return <SubagentWorkspace key={chat.id} chat={chat} FilePane={FilePreview}>
    <div className="m2-chat-layout">
      <PauseNoticeBar chat={chat} />
      <ChatStream chat={chat} />
      <div className="m2-composer-zone"><div className="m2-composer-center">
        <Dock chat={chat} />
        <div className="cp-slot" id="draftSlot"><Composer /></div>
      </div></div>
    </div>
  </SubagentWorkspace>;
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
  root.render(<p role="alert" className="desktop-error">无法读取工作台：{error.message}</p>);
});
