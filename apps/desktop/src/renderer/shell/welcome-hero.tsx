/** 重塑欢迎舞台：主题化 8-bit 像素徽章、工作区锚点、悬浮输入器、快捷起步胶囊与右下角场景互动切换条。 */
import { Folder, GitBranch, Layers, RefreshCw, Sparkles, TerminalSquare, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';
import { DEFAULT_BACKGROUND_THEME } from '../../shared/desktop';
import { BACKGROUND_THEMES } from '../effects/pixel-bg';
import { useWorkbench } from '../store';
import './welcome-hero.css';

interface QuickPrompt {
  /** 胶囊展示短标题。 */ label: string;
  /** 点击后填入草稿的完整中文提示。 */ prompt: string;
  /** 图标类型。 */ kind: 'arch' | 'fix' | 'review' | 'plan';
}

const QUICK_PROMPTS: readonly QuickPrompt[] = [
  {
    label: '梳理项目架构',
    prompt: '请梳理当前项目的目录结构、核心模块划分与主要运行入口。',
    kind: 'arch',
  },
  {
    label: '排查并修复报错',
    prompt: '帮我定位并修复当前工作区最近出现的报错或异常行为。',
    kind: 'fix',
  },
  {
    label: '审阅未提交改动',
    prompt: '请审阅当前工作区未提交的 Git 改动，指出潜在风险与优化建议。',
    kind: 'review',
  },
  {
    label: '规划新功能方案',
    prompt: '我想实现一个新功能，请先结合现有代码帮我拆解设计方案与边界条件。',
    kind: 'plan',
  },
];

const SCENE_HINTS: Record<string, string> = {
  vice: '点击公路触发超跑氮气与警灯追逐',
  kingdom: '点击问号砖顶出蘑菇与无敌星',
  hyrule: '点击篝火爆火星、点神庙放符文波',
  gameboy: '移动驾机、点击发射激光碎陨石',
};

function PromptIcon({ kind }: { /** 图标种类。 */ kind: QuickPrompt['kind'] }) {
  if (kind === 'arch') return <Layers size={13} aria-hidden="true" />;
  if (kind === 'fix') return <Wrench size={13} aria-hidden="true" />;
  if (kind === 'review') return <TerminalSquare size={13} aria-hidden="true" />;
  return <Sparkles size={13} aria-hidden="true" />;
}

/** 8-bit 像素风格 π 徽章，自动继承当前主题三段强调色。 */
function PixelPiBadge() {
  return <span className="welcome-pi-badge" aria-hidden="true">
    <svg viewBox="0 0 16 16" width="22" height="22" shapeRendering="crispEdges">
      <defs>
        <linearGradient id="welcomePixelPiGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="var(--prism-pink)" />
          <stop offset="52%" stopColor="var(--prism-violet)" />
          <stop offset="100%" stopColor="var(--prism-cyan)" />
        </linearGradient>
      </defs>
      <rect x="2" y="3" width="12" height="2" fill="url(#welcomePixelPiGrad)" />
      <rect x="4" y="5" width="2" height="5" fill="url(#welcomePixelPiGrad)" />
      <rect x="4" y="11" width="2" height="1" fill="url(#welcomePixelPiGrad)" opacity="0.6" />
      <rect x="10" y="5" width="2" height="8" fill="url(#welcomePixelPiGrad)" />
      <rect x="12" y="11" width="2" height="2" fill="url(#welcomePixelPiGrad)" opacity="0.82" />
    </svg>
  </span>;
}

/** 欢迎页舞台容器：保留中下部与右侧像素风景视野，居中承载主题化标题、输入器与快捷起步胶囊。 */
export function WelcomeStage({ children }: { /** 共享输入器插槽。 */ children: ReactNode }) {
  const project = useWorkbench(s => s.project);
  const repo = useWorkbench(s => s.repo);
  const background = useWorkbench(s => s.prefs.background ?? DEFAULT_BACKGROUND_THEME);
  const prefer = useWorkbench(s => s.prefer);
  const edit = useWorkbench(s => s.edit);

  const currentIdx = Math.max(0, BACKGROUND_THEMES.findIndex(item => item.id === background));
  const currentTheme = BACKGROUND_THEMES[currentIdx] ?? BACKGROUND_THEMES[0];
  const nextTheme = BACKGROUND_THEMES[(currentIdx + 1) % BACKGROUND_THEMES.length];

  function applyPrompt(prompt: string) {
    edit({ text: prompt });
    requestAnimationFrame(() => {
      const input = document.getElementById('welcomeInput') as HTMLTextAreaElement | null;
      if (!input) return;
      input.focus({ preventScroll: true });
      input.setSelectionRange(prompt.length, prompt.length);
    });
  }

  return <div className="welcome-stage welcome-redesign" id="welcomeStage">
    <div className="welcome-center-group">
      <header className="welcome-hero-card" id="welcomeHero">
        <div className="welcome-brand-row">
          <PixelPiBadge />
          <div className="welcome-brand-copy">
            <h1>准备就绪，开始今天的协作</h1>
            <div className="welcome-meta-row">
              <span className="welcome-workspace-pill" title={project.cwd || '通用工作台'}>
                <Folder size={12} aria-hidden="true" />
                <span>{project.cwd ? project.name : '通用工作台'}</span>
              </span>
              {repo?.head && <span className="welcome-branch-pill">
                <GitBranch size={11} aria-hidden="true" />
                <span>{repo.head}</span>
              </span>}
              <span className="welcome-theme-tag">{currentTheme.badge} · {currentTheme.label.split(' · ')[0]}</span>
            </div>
          </div>
        </div>
      </header>

      <div className="cp-slot" id="draftSlot">{children}</div>

      <div className="welcome-chips" role="group" aria-label="快捷起步建议">
        {QUICK_PROMPTS.map(item => (
          <button key={item.label} type="button" className="welcome-chip" onClick={() => applyPrompt(item.prompt)}>
            <PromptIcon kind={item.kind} />
            <span>{item.label}</span>
          </button>
        ))}
      </div>
    </div>

    <div className="welcome-scene-pill" title={SCENE_HINTS[currentTheme.id] ?? ''}>
      <span className="welcome-scene-dot" aria-hidden="true" />
      <span className="welcome-scene-name">{currentTheme.label.split(' · ')[0]}</span>
      <span className="welcome-scene-hint">{SCENE_HINTS[currentTheme.id]}</span>
      <button
        type="button"
        className="welcome-scene-cycle"
        aria-label={`切换为「${nextTheme.label}」动态背景`}
        title={`切换到：${nextTheme.label}`}
        onClick={() => prefer({ background: nextTheme.id })}
      >
        <RefreshCw size={12} aria-hidden="true" />
        <span>换背景</span>
      </button>
    </div>
  </div>;
}
