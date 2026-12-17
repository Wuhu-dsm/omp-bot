import { useEffect, useState, type ReactNode } from 'react';
import type { MermaidConfig } from '@streamdown/mermaid';
import { useWorkbench } from '../../store';
import { LoadingState } from '../ui';
import { CopyButton } from './copy';
import {
  DIAGRAM_CONTROLS,
  DIAGRAM_FIGURE,
  DIAGRAM_SCROLL,
  DIAGRAM_STATUS,
  VISUAL_ZOOM_BTN,
} from './styles';
import { VisualZoom } from './visual-zoom';

type Theme = 'light' | 'dark';
interface Drawing {
  /** 浏览器只按图片解释，不挂载 SVG 节点与交互回调。 */ src: string;
  /** 保留原始画布宽度；宽图可以平移而不是强制压缩。 */ width: number;
  /** 与宽度一起稳定图片初次布局。 */ height: number;
}

const palettes = {
  light: { darkMode: false, background: '#f7f8fa', primaryColor: '#e7eefa', primaryTextColor: '#17243a',
    primaryBorderColor: '#728dbb', lineColor: '#526a94', secondaryColor: '#e8f3ef', tertiaryColor: '#f0ebf8' },
  dark: { darkMode: true, background: '#0b0c10', primaryColor: '#202e48', primaryTextColor: '#eef3fb',
    primaryBorderColor: '#829bc3', lineColor: '#aabfe4', secondaryColor: '#20362f', tertiaryColor: '#322944' },
};
const config: MermaidConfig = { startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
  theme: 'base', fontFamily: 'system-ui, sans-serif', arrowMarkerAbsolute: false, htmlLabels: false,
  flowchart: { htmlLabels: false }, maxTextSize: 16384, maxEdges: 160, logLevel: 'fatal' };
let serial = 0;

async function draw(source: string, theme: Theme, signal: AbortSignal): Promise<Drawing | null> {
  // Mermaid 及各图种仅在首次出现闭合且合规的围栏时加载。插件内部串行安装固定配置。
  const { createMermaidPlugin } = await import('@streamdown/mermaid');
  if (signal.aborted) return null;
  const renderer = createMermaidPlugin().getMermaid({ ...config, themeVariables: palettes[theme] });
  const { svg } = await renderer.render(`desktopGraph${++serial}`, source);
  if (signal.aborted) return null;
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
  const [, , width, height] = root.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number) ?? [];
  if (root.localName !== 'svg' || !width || !height || !Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) return null;
  // SVG 图片上下文不运行脚本、不处理 SVG 链接，也不加载图内引用资源。
  return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, width: Math.ceil(width), height: Math.ceil(height) };
}

/** 合规图片就地显示。重绘仅依赖围栏原文与主题，后续流式文字不重新排图。 */
export function MermaidFigure({ source, fallback }: {
  /** 已闭合且通过离线策略的 Mermaid 源码。 */ source: string;
  /** 排图期间或失败时保留原有可复制代码。 */ fallback: ReactNode;
}) {
  const theme = useWorkbench(s => s.prefs.theme);
  const [latest, setLatest] = useState<{ source: string; drawing: Drawing | null }>();
  useEffect(() => {
    const controller = new AbortController();
    const commit = (drawing: Drawing | null) => {
      if (!controller.signal.aborted) setLatest({ source, drawing });
    };
    void draw(source, theme, controller.signal).then(commit, () => commit(null));
    return () => controller.abort();
  }, [source, theme]);

  const result = latest?.source === source ? latest : undefined;
  if (!result?.drawing) return <>
    {fallback}
    {result
      ? <span className={DIAGRAM_STATUS} role="status">无法绘制图表，已保留源码</span>
      : <LoadingState variant="compact" className={DIAGRAM_STATUS} label="正在绘制图表" />}
  </>;
  const graphic = <img {...result.drawing} alt="Mermaid 图表" draggable={false} />;
  return <figure className={DIAGRAM_FIGURE} data-md-diagram>
    <figcaption><span>Mermaid 图表</span><div className={DIAGRAM_CONTROLS}>
      <CopyButton label="复制图表源码" text={() => source} className={VISUAL_ZOOM_BTN} kind="diagram" />
      <VisualZoom kind="图表">{graphic}</VisualZoom>
    </div></figcaption>
    <div className={DIAGRAM_SCROLL} role="region" tabIndex={0} aria-label="图表画布">{graphic}</div>
  </figure>;
}
