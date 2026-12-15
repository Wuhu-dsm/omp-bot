/** 离线 Markdown 渲染。每条样例只解析一次，逐批写入现有的高亮文本节点。 */
(() => {
  const { markdownit, hljs } = window.streamVendors;
  const md = markdownit({ html: false, breaks: true, linkify: false });
  const escape = md.utils.escapeHtml;
  const aliases = new Map(Object.entries({
    vue: 'xml', svelte: 'xml', astro: 'xml', zsh: 'bash', shell: 'bash', console: 'shell',
    ps1: 'powershell', docker: 'dockerfile', 'c#': 'csharp', 'f#': 'fsharp', jsonc: 'json',
  }));
  const labels = new Map(Object.entries({
    tsx: 'TSX', jsx: 'JSX', html: 'HTML', xml: 'XML', vue: 'Vue', astro: 'Astro',
    svelte: 'Svelte', toml: 'TOML', ini: 'INI', php: 'PHP', jsonc: 'JSONC', text: '纯文本', plaintext: '纯文本',
  }));
  md.disable('image');
  md.validateLink = url => /^https?:\/\//i.test(url);
  md.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
    tokens[index].attrSet('target', '_blank');
    tokens[index].attrSet('rel', 'noreferrer noopener');
    return renderer.renderToken(tokens, index, options);
  };

  /** 仅按围栏声明的语言高亮，不猜测无标签片段，文件名保持纯文本。 */
  function snippet(tokens, index) {
    const token = tokens[index];
    const [lang, ...file] = token.info.trim().split(/\s+/);
    const key = lang.toLowerCase();
    const source = token.content.replace(/\n$/, '');
    const language = aliases.get(key) ?? key;
    const grammar = hljs.getLanguage(language);
    const title = labels.get(key) || grammar?.name || lang || '纯文本';
    const syntax = grammar ? hljs.highlight(source, { language, ignoreIllegals: true }).value : escape(source);
    const label = file.length ? `${file.join(' ')} · ${title}` : title;
    return `<div class="stream-snippet">
      <div class="stream-file">${window.reviewIcon('code', 15)}<span>${escape(label)}</span>
        <button type="button" data-action="code" class="stream-copy" aria-label="复制代码">${window.reviewIcon('copy', 14)}复制代码</button>
      </div>
      <pre tabindex="0" aria-label="${escape(label)}"><code>${syntax}</code></pre>
    </div>\n`;
  }
  md.renderer.rules.fence = snippet;
  md.renderer.rules.code_block = snippet;
  md.renderer.rules.table_open = () => '<div class="stream-table"><table>';
  md.renderer.rules.table_close = () => '</table></div>\n';

  /** 用 Unicode 码点分段，避免在增量输出时截断代理对。 */
  function prepare(article) {
    let total = 0;
    // 表格以行为单位揭示，避免预先露出后续空行的边框。
    const elements = [...article.children].flatMap(element =>
      element.matches('.stream-table') ? [...element.querySelectorAll('tr')] : element);
    const blocks = elements.map(element => {
      const start = total;
      const nodes = [];
      const code = element.querySelector('pre');
      const walker = document.createTreeWalker(code || element, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const letters = Array.from(node.data);
        nodes.push({ node, letters, at: total, visible: letters.length });
        total += letters.length;
      }
      return { element, start, end: total, nodes, copy: element.querySelector('.stream-copy') };
    });
    return fraction => {
      const count = Math.floor(total * fraction);
      for (const { element, start, end, nodes, copy } of blocks) {
        element.hidden = count <= start && fraction < 1;
        if (copy) copy.hidden = count < end;
        if (element.hidden) continue;
        for (const part of nodes) {
          const length = Math.min(part.letters.length, Math.max(0, count - part.at));
          if (part.visible === length) continue;
          part.visible = length;
          part.node.data = part.letters.slice(0, length).join('');
        }
      }
    };
  }
  window.streamMarkdown = {
    render: text => md.render(text),
    prepare,
  };
})();
