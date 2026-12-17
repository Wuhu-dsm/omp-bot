import { useEffect, useState, type CSSProperties } from 'react';
import type { CodeHighlighterPlugin, HighlightResult } from '@streamdown/code';
import type { BundledLanguage, ThemedToken } from 'shiki';
import { MD_SYNTAX_TOKEN } from './styles';

let highlighter: CodeHighlighterPlugin | undefined;
let loadingHighlighter: Promise<CodeHighlighterPlugin> | undefined;
const specialNames: Readonly<Record<string, string>> = {
  dockerfile: 'dockerfile', makefile: 'makefile', gemfile: 'ruby', rakefile: 'ruby',
  '.bashrc': 'bash', '.bash_profile': 'bash', '.gitignore': 'gitignore',
  h: 'c', hpp: 'cpp', sh: 'bash', zsh: 'bash', ps1: 'powershell',
  mts: 'ts', cts: 'ts', mjs: 'js', cjs: 'js', cs: 'csharp', kt: 'kotlin',
  rs: 'rust', rb: 'ruby', ex: 'elixir', exs: 'elixir', vue: 'vue',
};

/** 从路径取文件名与打包的语法，支持 Windows 和 Unix 路径。 */
export function fileInfo(path: string) {
  const split = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1;
  const name = path.slice(split);
  const lower = name.toLowerCase();
  const extension = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : '';
  const language = specialNames[lower] ?? specialNames[extension] ?? extension;
  return { name, directory: path.slice(0, split), language };
}

/** 首个带语言的代码块才加载 Shiki；语法和双主题均来自本地。 */
export function useSyntax(text: string, language: string, streaming = false) {
  const [latest, setLatest] = useState<{ text: string; language: string; result: HighlightResult }>();
  useEffect(() => {
    const lang = language.trim().toLowerCase() as BundledLanguage;
    if (!text || !lang) return;
    let active = true;
    const commit = (result: HighlightResult) => {
      if (active) setLatest({ text, language, result });
    };
    const highlight = (code: CodeHighlighterPlugin) => {
      if (!active || !code.supportsLanguage(lang)) return;
      const cached = code.highlight({ code: text, language: lang, themes: code.getThemes(), isIncomplete: streaming }, commit);
      if (cached) commit(cached);
    };
    if (highlighter) highlight(highlighter);
    else {
      loadingHighlighter ??= import('@streamdown/code').then(({ code }) => highlighter = code);
      void loadingHighlighter.then(highlight);
    }
    return () => { active = false; };
  }, [text, language, streaming]);
  return latest?.text === text && latest.language === language ? latest.result.tokens : undefined;
}

/** 由 React 输出纯文本和有限样式，不注入高亮器生成的 HTML。 */
export function SyntaxLine({ tokens, plain }: {
  /** 可用的词法片段。 */ tokens?: ThemedToken[];
  /** 尚未载入语法或未知语言时的原文。 */ plain: string;
}) {
  if (!tokens) return plain;
  return tokens.map((token, index) => {
    const style = typeof token.htmlStyle === 'object' ? token.htmlStyle : undefined;
    return <span key={index} className={MD_SYNTAX_TOKEN} style={{
      '--syntax-light': style?.color ?? token.color,
      '--syntax-dark': style?.['--shiki-dark'] ?? style?.color ?? token.color,
      fontStyle: style?.['font-style'], fontWeight: style?.['font-weight'],
      textDecoration: style?.['text-decoration'],
    } as CSSProperties}>{token.content}</span>;
  });
}

/** 需要整体展示的原始命令、代码围栏等，复用同一套离线高亮。 */
export function HighlightedText({ text, language, streaming }: {
  /** 不含界面标记的代码原文。 */ text: string;
  /** 显式或由文件名得出的语言。 */ language: string;
  /** 代码是否仍在接收增量。 */ streaming?: boolean;
}) {
  const tokens = useSyntax(text, language, streaming);
  if (!tokens) return text;
  return tokens.map((line, index) => <span key={index}>{index > 0 && '\n'}<SyntaxLine tokens={line} plain="" /></span>);
}
