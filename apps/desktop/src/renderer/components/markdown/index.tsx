import 'katex/dist/katex.min.css';
import { createContext, memo, useContext, type ComponentProps } from 'react';
import { Streamdown, useIsCodeFenceIncomplete, type ExtraProps, type StreamdownProps } from 'streamdown';
import { CopyButton } from './copy';
import { localFileLinks, MarkdownFile } from './file-links';
import { MermaidFigure } from './mermaid-figure';
import { isOfflineDiagram } from './mermaid-policy';
import { richContent } from './rich-content';
import { HighlightedText } from './syntax';
import { FormulaElement } from './visual-zoom';
import {
  DIAGRAM_STATUS,
  MD_IMAGE_ALT,
  MD_PROSE,
  MD_SNIPPET,
  MD_SNIPPET_COPY,
  MD_SNIPPET_HEAD,
  MD_TABLE,
} from './styles';

const Streaming = createContext(false);
const noRawHtml = { allowDangerousHtml: false };
const preserveMathFences = { inlineKatex: false, katex: false };
const filePlugins: NonNullable<StreamdownProps['rehypePlugins']> = [localFileLinks];

/** Streamdown 解析围栏，复制只使用 AST 中的代码文本，不包含语言或装饰。 */
function CodeFence({ node, children }: ComponentProps<'pre'> & ExtraProps) {
  const incompleteFence = useIsCodeFenceIncomplete();
  const streaming = useContext(Streaming);
  const code = node?.children.find(child => child.type === 'element' && child.tagName === 'code');
  if (code?.type !== 'element') return <pre>{children}</pre>;
  let raw = '';
  for (const child of code.children) if (child.type === 'text') raw += child.value;
  const text = raw.endsWith('\n') ? raw.slice(0, -1) : raw;
  const classes = code.properties.className;
  const language = Array.isArray(classes)
    ? classes.find((item): item is string => typeof item === 'string' && item.startsWith('language-'))?.slice(9) ?? '' : '';
  const info = code.properties.metastring;
  const incomplete = streaming && incompleteFence;
  const diagram = language.toLowerCase() === 'mermaid';
  const snippet = <div className={MD_SNIPPET} data-streamdown="code-block" data-language={language || undefined}>
    <div className={MD_SNIPPET_HEAD}>
      <span>{[language, typeof info === 'string' ? info : ''].filter(Boolean).join(' ') || '纯文本'}</span>
      {!incomplete && <CopyButton label="复制代码" text={() => text} className={MD_SNIPPET_COPY} kind="code" showLabel />}
    </div>
    <pre tabIndex={0} dir="ltr" aria-label="代码"><code>{diagram ? text
      : <HighlightedText text={text} language={language} streaming={incomplete} />}</code></pre>
  </div>;
  if (!diagram || incomplete || node?.properties.dataMdDiagramClosed !== true) return snippet;
  if (!isOfflineDiagram(text)) return <>{snippet}<span className={DIAGRAM_STATUS} role="status">
    图表含不支持的配置、交互或资源，已保留源码
  </span></>;
  return <MermaidFigure source={text} fallback={snippet} />;
}

const components = {
  pre: CodeFence,
  'md-formula': FormulaElement,
  button: MarkdownFile,
  img: ({ alt }: ComponentProps<'img'>) => <span className={MD_IMAGE_ALT}>{alt || '图片'}</span>,
  a: ({ href, children, title }: ComponentProps<'a'>) => href && /^(https?:\/\/|mailto:)/i.test(href)
    ? <a href={href} title={title} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>,
  table: ({ children }: ComponentProps<'table'>) => <div className={MD_TABLE} tabIndex={0} role="region" aria-label="表格"><table>{children}</table></div>,
} as StreamdownProps['components'];

interface MarkdownProps {
  /** 当前正文段原文，不混入工具结果。 */ text: string;
  /** 仅当前仍接收增量的正文段启用补全。 */ streaming?: boolean;
  /** 已在流式模式挂载的轮次沿用现有节点，冷读历史使用静态模式。 */ live?: boolean;
}

/** 渲染离线正文；禁止原始 HTML，只保留 Markdown 图片的替代文字。 */
export const MarkdownBody = memo(function MarkdownBody({ text, streaming = false, live = false }: MarkdownProps) {
  return <article className={MD_PROSE} data-streaming={streaming ? 'true' : undefined}>
    <Streaming.Provider value={streaming}>
      <Streamdown mode={live || streaming ? 'streaming' : 'static'} isAnimating={streaming}
        parseIncompleteMarkdown={streaming} remend={preserveMathFences} plugins={richContent}
        remarkRehypeOptions={noRawHtml} rehypePlugins={filePlugins}
        skipHtml components={components} controls={false} lineNumbers={false} dir="auto">
        {text}
      </Streamdown>
    </Streaming.Provider>
  </article>;
});
