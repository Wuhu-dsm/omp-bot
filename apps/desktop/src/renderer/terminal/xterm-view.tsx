/** 基于 @xterm/xterm 与 FitAddon 的真交互终端画布（双主题同步、零 CLS 自适应缩放、零高频 React 重渲染）。 */
import { FitAddon } from '@xterm/addon-fit';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef } from 'react';
import { DEFAULT_BACKGROUND_THEME, type BackgroundTheme } from '../../shared/desktop';
import { useWorkbench } from '../store';
import { readTerminalBuffer, subscribeTerminalOutput } from './state';
import { TERM_XTERM_HOST_CLASS } from './styles';

const TERM_ACCENTS: Record<BackgroundTheme, { darkCursor: string; lightCursor: string; darkSel: string; lightSel: string }> = {
  vice: { darkCursor: '#1ae8f6', lightCursor: '#f43f7f', darkSel: 'rgba(255, 79, 163, 0.28)', lightSel: 'rgba(0, 163, 180, 0.22)' },
  kingdom: { darkCursor: '#ffd447', lightCursor: '#2563eb', darkSel: 'rgba(96, 165, 250, 0.28)', lightSel: 'rgba(37, 99, 235, 0.20)' },
  hyrule: { darkCursor: '#38e8ff', lightCursor: '#0891b2', darkSel: 'rgba(56, 232, 255, 0.25)', lightSel: 'rgba(15, 118, 110, 0.20)' },
  gameboy: { darkCursor: '#4ade80', lightCursor: '#1f4d28', darkSel: 'rgba(74, 222, 128, 0.26)', lightSel: 'rgba(35, 83, 44, 0.22)' },
};

function buildTerminalTheme(theme: 'dark' | 'light', bg: BackgroundTheme): ITheme {
  const accent = TERM_ACCENTS[bg] ?? TERM_ACCENTS.vice;
  if (theme === 'light') {
    const dmg = bg === 'gameboy';
    return {
      ...LIGHT_THEME,
      background: 'rgba(0, 0, 0, 0)',
      foreground: dmg ? '#142b19' : LIGHT_THEME.foreground,
      cursor: accent.lightCursor,
      cursorAccent: dmg ? '#ebf2dc' : '#ffffff',
      selectionBackground: accent.lightSel,
    };
  }
  return {
    ...DARK_THEME,
    background: 'rgba(0, 0, 0, 0)',
    foreground: bg === 'gameboy' ? '#dff9e6' : DARK_THEME.foreground,
    cursor: accent.darkCursor,
    cursorAccent: '#08090c',
    selectionBackground: accent.darkSel,
  };
}

const DARK_THEME: ITheme = {
  background: '#08090c',
  foreground: '#eceef4',
  cursor: '#eceef4',
  cursorAccent: '#08090c',
  selectionBackground: 'rgba(99, 179, 255, 0.28)',
  black: '#181a20',
  red: '#f87171',
  green: '#34d399',
  yellow: '#fbbf24',
  blue: '#60a5fa',
  magenta: '#c084fc',
  cyan: '#22d3ee',
  white: '#e2e8f0',
  brightBlack: '#64748b',
  brightRed: '#fca5a5',
  brightGreen: '#6ee7b7',
  brightYellow: '#fde68a',
  brightBlue: '#93c5fd',
  brightMagenta: '#d8b4fe',
  brightCyan: '#67e8f9',
  brightWhite: '#f8fafc',
};

const LIGHT_THEME: ITheme = {
  background: '#f9fafc',
  foreground: '#141722',
  cursor: '#141722',
  cursorAccent: '#f9fafc',
  selectionBackground: 'rgba(2, 132, 199, 0.22)',
  black: '#1e293b',
  red: '#dc2626',
  green: '#059669',
  yellow: '#b45309',
  blue: '#0284c7',
  magenta: '#7c3aed',
  cyan: '#0e7490',
  white: '#475569',
  brightBlack: '#64748b',
  brightRed: '#ef4444',
  brightGreen: '#10b981',
  brightYellow: '#d97706',
  brightBlue: '#2563eb',
  brightMagenta: '#9333ea',
  brightCyan: '#0891b2',
  brightWhite: '#0f172a',
};

interface XtermViewProps {
  /** 终端标签唯一标识（切换标签时重新绑定缓冲区与数据流）。 */ terminalId: string;
  /** 是否允许键入（已退出时设为只读）。 */ interactive: boolean;
  /** 是否处于可见选中态（避免隐藏态无效 fit）。 */ active: boolean;
  /** 用户敲击键盘或粘贴文本的回调。 */ onInput(data: string): void;
  /** 终端行列尺寸变化回调。 */ onResize(cols: number, rows: number): void;
}

/** 承载真实 PTY 流的交互终端视口，容器声明 strict containment 确保零布局偏移。 */
export function XtermView({ terminalId, interactive, active, onInput, onResize }: XtermViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const callbacks = useRef({ onInput, onResize, interactive });
  callbacks.current = { onInput, onResize, interactive };
  const theme = useWorkbench(s => s.prefs.theme);
  const background = useWorkbench(s => s.prefs.background ?? DEFAULT_BACKGROUND_THEME);
  const copyText = useWorkbench(s => s.client.window.copyText);

  useEffect(() => {
    const host = containerRef.current;
    if (!host) return;
    const term = new Terminal({
      fontFamily: '"JetBrains Mono", "SF Mono", "Cascadia Code", Menlo, Consolas, monospace',
      fontSize: 12.5,
      lineHeight: 1.5,
      cursorBlink: true,
      cursorStyle: 'block',
      scrollback: 4000,
      allowProposedApi: true,
      allowTransparency: true,
      theme: buildTerminalTheme(theme, background),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    termRef.current = term;
    fitRef.current = fit;

    // 拦截有选区时的 Cmd/Ctrl+C 为系统复制，无选区时放行作为终端 Ctrl+C 中断信号。
    term.attachCustomKeyEventHandler(event => {
      if (event.type === 'keydown' && (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'c') {
        const selected = term.getSelection();
        if (selected) {
          void copyText(selected);
          term.clearSelection();
          return false;
        }
      }
      return true;
    });

    const cached = readTerminalBuffer(terminalId);
    if (cached) term.write(cached);

    const onDataDisposable = term.onData(data => {
      if (callbacks.current.interactive) callbacks.current.onInput(data);
    });
    const unsubOutput = subscribeTerminalOutput(terminalId, chunk => term.write(chunk));

    let lastCols = 0;
    let lastRows = 0;
    let rafId = 0;
    const syncSize = () => {
      rafId = 0;
      if (!host.clientWidth || !host.clientHeight) return;
      try {
        fit.fit();
        if (term.cols !== lastCols || term.rows !== lastRows) {
          lastCols = term.cols;
          lastRows = term.rows;
          callbacks.current.onResize(term.cols, term.rows);
        }
      } catch {
        // 容器离屏或销毁瞬间忽略
      }
    };
    const scheduleFit = () => {
      if (!rafId) rafId = window.requestAnimationFrame(syncSize);
    };

    const observer = new ResizeObserver(scheduleFit);
    observer.observe(host);
    scheduleFit();

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      unsubOutput();
      onDataDisposable.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [copyText, terminalId]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.theme = buildTerminalTheme(theme, background);
    term.options.cursorBlink = interactive;
  }, [theme, background, interactive]);

  useEffect(() => {
    if (!active) return;
    const fit = fitRef.current;
    const term = termRef.current;
    const host = containerRef.current;
    if (!fit || !term || !host) return;
    const id = window.requestAnimationFrame(() => {
      if (!host.clientWidth || !host.clientHeight) return;
      try { fit.fit(); } catch { /* 忽略 */ }
      if (interactive) term.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [active, interactive, terminalId]);

  return <div className={TERM_XTERM_HOST_CLASS} ref={containerRef} data-xterm-host={terminalId} />;
}
