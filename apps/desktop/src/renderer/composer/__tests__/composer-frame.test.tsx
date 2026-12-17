/** 回归验证输入器单层外框（#3A）与紧凑附件条（#3B）的样式契约与 DOM 结构。 */
import { beforeAll, expect, test } from 'bun:test';
import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Tooltip } from 'radix-ui';
import type { ComposerAsset } from '../../../shared/input';
import { bootTestWorkbench } from '../../stream/__tests__/boot';
import { AttachmentRail } from '../attachments/rail';
import { ComposerFrame } from '../frame';

beforeAll(bootTestWorkbench);

const readCss = async (relativePath: string) =>
  (await Bun.file(new URL(relativePath, import.meta.url)).text()).replace(/\r\n/g, '\n');

/** 提取 CSS 中首个匹配规则块的声明体，便于精确断言契约。 */
function ruleBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return match?.[1] ?? '';
}

test('#3A 输入器仅由 .cp-edge 与 .cp-editor 构成单层边框，移除 .cp-wrap 外层套框', async () => {
  const composerCss = await readCss('../composer.css');
  const chatMotionCss = await readCss('../../styles/chat-motion.css');
  const workspaceCss = await readCss('../../subagents/workspace.css');

  const wrapRule = ruleBlock(
    composerCss,
    '.cp-wrap.composer-wrap,\n.cp-wrap.composer-wrap:not(:has(.cp-targets))',
  );
  expect(wrapRule).toContain('padding: 0;');
  expect(wrapRule).toContain('border: 0;');
  expect(wrapRule).toContain('border-radius: 0;');
  expect(wrapRule).toContain('background: transparent;');
  expect(wrapRule).toContain('box-shadow: none;');
  expect(wrapRule).toContain('backdrop-filter: none;');

  const targetsRule = ruleBlock(composerCss, '.cp-wrap.composer-wrap .cp-targets');
  expect(targetsRule).toContain('margin-bottom: 6px;');
  const runningRule = ruleBlock(composerCss, '.sa-running-bar');
  expect(runningRule).toContain('margin-bottom: 6px;');

  const edgeRule = ruleBlock(composerCss, '.cp-wrap.composer-wrap .cp-edge');
  expect(edgeRule).toContain('border-radius: 20px;');
  expect(edgeRule).toContain('padding: 1px;');
  expect(edgeRule).toContain('box-shadow: var(--cp-shadow);');

  const edgeRimRule = ruleBlock(composerCss, '.cp-wrap.composer-wrap .cp-edge::before');
  expect(edgeRimRule).toContain('background: var(--cp-rim);');
  expect(edgeRimRule).toContain('mask-composite: exclude;');

  const edgeFocusRule = ruleBlock(composerCss, '.cp-wrap.composer-wrap .cp-edge:has(textarea:focus)');
  expect(edgeFocusRule).toContain('var(--cp-focus)');
  const edgeFocusRimRule = ruleBlock(composerCss, '.cp-wrap.composer-wrap .cp-edge:has(textarea:focus)::before');
  expect(edgeFocusRimRule).toContain('background: var(--prism-grad-h);');

  const editorRule = ruleBlock(composerCss, '.cp-wrap.composer-wrap .cp-editor');
  expect(editorRule).toContain('border-radius: 19px;');
  expect(editorRule).toContain('backdrop-filter: blur(');

  const darkEditorRule = ruleBlock(composerCss, 'html[data-theme="dark"] .cp-wrap.composer-wrap .cp-editor');
  expect(darkEditorRule).toContain('var(--surface-popover)');
  expect(darkEditorRule).toContain('backdrop-filter: blur(16px);');

  // chat-motion.css 不再给 .cp-wrap 叠加背景或磨砂，改为作用在 .cp-editor 上。
  expect(chatMotionCss).not.toContain('.cp-wrap');
  expect(chatMotionCss).toContain('.cp-editor');

  // 子代理定向输入器保持外层排版留白且不恢复双边框。
  expect(workspaceCss).toContain('.sa-composer.cp-wrap.composer-wrap:not(:has(.cp-targets))');
  const saRule = ruleBlock(workspaceCss, '.sa-composer,\n.sa-composer.cp-wrap.composer-wrap:not(:has(.cp-targets))');
  expect(saRule).toContain('padding:');
  expect(saRule).not.toContain('border:');
  expect(saRule).not.toContain('background:');
});

test('#3A ComposerFrame 保持 .cp-edge > .cp-editor DOM 契约完整（兼容 s2-view.mjs）', () => {
  const html = renderToStaticMarkup(
    <Tooltip.Provider>
      <ComposerFrame
        input={createRef<HTMLTextAreaElement>()}
        inputId="chatInput"
        buttonId="sendChatBtn"
        draft={{ text: '测试单边框输入器' }}
        sendKey="enter"
        action="send"
        allowed
        hint="发送"
        placeholder="描述你的任务…"
        label="输入任务"
        controls={<span className="cp-space" />}
        edit={() => {}}
        execute={() => {}}
      />
    </Tooltip.Provider>,
  );

  expect(html).toMatch(/<div class="cp-edge"><div class="cp-editor">[\s\S]*<textarea[^>]*id="chatInput"[\s\S]*<div class="cp-bar">[\s\S]*<button[^>]*id="sendChatBtn"[^>]*class="cp-send"/);
});

test('#3B 附件条使用紧凑 40px 比例、无空列弹性左对齐与 16px 圆形角标移除键', async () => {
  const css = await readCss('../attachments/attachments.css');

  const stripRule = ruleBlock(css, '.cp-attach-strip.cp-files:not(:empty)');
  expect(stripRule).toContain('display: flex;');
  expect(stripRule).toContain('align-items: center;');
  expect(stripRule).toContain('gap: 4px;');
  expect(stripRule).toContain('margin: 0 0 8px;');
  expect(stripRule).toContain('padding: 0 0 8px;');
  expect(stripRule).toContain('border-bottom: 1px solid var(--border-hairline);');
  expect(stripRule).not.toContain('grid-template-columns');

  const scrollRule = ruleBlock(css, '.cp-attach-scroll');
  expect(scrollRule).toContain('flex: 1;');
  expect(scrollRule).toContain('min-width: 0;');
  expect(scrollRule).not.toContain('grid-area');

  const trackRule = ruleBlock(css, '.cp-attach-track');
  expect(trackRule).toContain('gap: 8px;');
  expect(trackRule).toContain('padding: 5px 4px 2px 2px;');

  const cardRule = ruleBlock(css, '.cp-attach-card');
  expect(cardRule).toContain('height: 40px;');

  const imageCardRule = ruleBlock(css, '.cp-attach-card[data-input-asset=image]');
  expect(imageCardRule).toContain('width: 40px;');
  expect(imageCardRule).toContain('height: 40px;');

  const imageItemRule = ruleBlock(css, '.cp-attach-card[data-input-asset=image] .cp-attach-item');
  expect(imageItemRule).toContain('border-radius: 8px;');

  const imgRule = ruleBlock(css, '.cp-attach-item > img');
  expect(imgRule).toContain('width: 100%;');
  expect(imgRule).toContain('height: 100%;');
  expect(imgRule).toContain('object-fit: cover;');

  const glyphRule = ruleBlock(css, '.cp-attach-glyph');
  expect(glyphRule).toContain('width: 28px;');
  expect(glyphRule).toContain('height: 28px;');

  const removeRule = ruleBlock(css, '.cp-attach-strip button.cp-attach-remove');
  expect(removeRule).toContain('width: 16px;');
  expect(removeRule).toContain('height: 16px;');
  expect(removeRule).toContain('border-radius: 999px;');
  expect(removeRule).toContain('top: -4px;');
  expect(removeRule).toContain('right: -4px;');

  const restImageRemoveRule = ruleBlock(css, '.cp-attach-card[data-input-asset=image] .cp-attach-remove');
  expect(restImageRemoveRule).toContain('opacity:');
});

test('#3B AttachmentRail 渲染紧凑图片缩略图、紧凑文件图标与 10px 圆形关闭图标', () => {
  const files: ComposerAsset[] = [
    { id: 'img-1', kind: 'image', name: 'preview.png', size: 1024, thumbnail: 'data:image/png;base64,AA==' },
    { id: 'doc-1', kind: 'file', name: 'notes.md', size: 256 },
    { id: 'paste-1', kind: 'paste', mode: 'inline', text: 'line1\nline2' },
  ];

  const html = renderToStaticMarkup(
    <Tooltip.Provider>
      <AttachmentRail
        files={files}
        showMenu={() => {}}
        open={() => {}}
        image={async () => ''}
        remove={() => {}}
        configure={() => {}}
        restore={() => {}}
        copy={() => {}}
      />
    </Tooltip.Provider>,
  );

  // 翻页箭头默认隐藏，不占据左右空列。
  expect(html).toMatch(/<button[^>]*hidden=""[^>]*class="cp-attach-page cp-attach-prev"/);
  expect(html).toMatch(/<button[^>]*hidden=""[^>]*class="cp-attach-page cp-attach-next"/);
  // 图片缩略图与紧凑移除图标（10px）。
  expect(html).toContain('data-input-asset="image"');
  expect(html).toContain('<img src="data:image/png;base64,AA==" alt="" draggable="false"/>');
  expect(html).toMatch(/class="cp-attach-remove"[^>]*aria-label="移除 preview\.png"[^>]*><svg[^>]*width="10" height="10"/);
  // 非图片和折叠粘贴卡使用紧凑 15px 图标。
  expect(html).toMatch(/class="cp-attach-glyph"[^>]*><svg[^>]*width="15" height="15"/);
});
