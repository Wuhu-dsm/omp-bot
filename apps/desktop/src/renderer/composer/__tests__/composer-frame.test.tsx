/** 回归验证输入器单层外框（#3A）与紧凑附件条（#3B）的 Tailwind v4 样式契约与 DOM 结构。 */
import { beforeAll, expect, test } from 'bun:test';
import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Tooltip } from 'radix-ui';
import type { ComposerAsset } from '../../../shared/input';
import { bootTestWorkbench } from '../../stream/__tests__/boot';
import { SA_RUNNING_BAR } from '../../subagents/styles';
import { AttachmentRail } from '../attachments/rail';
import {
  ATTACH_CARD_BASE,
  ATTACH_CARD_IMAGE,
  ATTACH_GLYPH_BASE,
  ATTACH_ITEM_IMAGE,
  ATTACH_REMOVE_BTN,
  ATTACH_REMOVE_REST_IMAGE,
  ATTACH_SCROLL,
  ATTACH_STRIP,
  ATTACH_TRACK,
} from '../attachments/styles';
import {
  cpEdgeClass,
  cpEditorClass,
  cpTargetsClass,
  cpWrapAgentClass,
  cpWrapMainClass,
} from '../composer.styles';
import { ComposerFrame } from '../frame';

beforeAll(bootTestWorkbench);

test('#3A 输入器仅由 .cp-edge 与 .cp-editor 构成单层边框，移除 .cp-wrap 外层套框', () => {
  expect(cpWrapMainClass).toContain('p-0');
  expect(cpWrapMainClass).toContain('border-0');
  expect(cpWrapMainClass).toContain('rounded-none');
  expect(cpWrapMainClass).toContain('bg-transparent');
  expect(cpWrapMainClass).toContain('shadow-none');
  expect(cpWrapMainClass).toContain('backdrop-blur-none');

  expect(cpTargetsClass).toContain('mb-[6px]');
  expect(SA_RUNNING_BAR).toContain('mb-[6px]');

  expect(cpEdgeClass).toContain('rounded-[20px]');
  expect(cpEdgeClass).toContain('p-px');
  expect(cpEdgeClass).toContain('[box-shadow:var(--cp-shadow)]');
  expect(cpEdgeClass).toContain('before:[background:var(--cp-rim)]');
  expect(cpEdgeClass).toContain('before:[mask-composite:exclude]');
  expect(cpEdgeClass).toContain('has-[textarea:focus]:[box-shadow:var(--cp-shadow),var(--cp-focus)]');
  expect(cpEdgeClass).toContain('has-[textarea:focus]:before:[background:var(--prism-grad-h)]');

  expect(cpEditorClass).toContain('rounded-[19px]');
  expect(cpEditorClass).toContain('backdrop-blur-[18px]');
  expect(cpEditorClass).toContain('dark:bg-[color-mix(in_srgb,var(--surface-popover)_82%,transparent)]');
  expect(cpEditorClass).toContain('dark:backdrop-blur-[16px]');

  // 子代理定向输入器保持外层排版留白且不恢复双边框。
  expect(cpWrapAgentClass).toContain('pt-[6px]');
  expect(cpWrapAgentClass).toContain('border-0');
  expect(cpWrapAgentClass).toContain('bg-transparent');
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

  expect(html).toMatch(/<div class="[^"]*\bcp-edge\b[^"]*"><div class="[^"]*\bcp-editor\b[^"]*">[\s\S]*<textarea[^>]*id="chatInput"[\s\S]*<div class="[^"]*\bcp-bar\b[^"]*">[\s\S]*<button[^>]*id="sendChatBtn"[^>]*class="[^"]*\bcp-send\b[^"]*"/);
});

test('#3B 附件条使用紧凑 40px 比例、无空列弹性左对齐与 16px 圆形角标移除键', () => {
  expect(ATTACH_STRIP).toContain('flex');
  expect(ATTACH_STRIP).toContain('items-center');
  expect(ATTACH_STRIP).toContain('gap-[4px]');
  expect(ATTACH_STRIP).toContain('mb-[8px]');
  expect(ATTACH_STRIP).toContain('pb-[8px]');
  expect(ATTACH_STRIP).toContain('border-b');
  expect(ATTACH_STRIP).toContain('border-hairline');
  expect(ATTACH_STRIP).not.toContain('grid-cols');

  expect(ATTACH_SCROLL).toContain('flex-1');
  expect(ATTACH_SCROLL).toContain('min-w-0');

  expect(ATTACH_TRACK).toContain('gap-[8px]');
  expect(ATTACH_TRACK).toContain('pt-[5px]');
  expect(ATTACH_TRACK).toContain('pr-[4px]');
  expect(ATTACH_TRACK).toContain('pb-[2px]');
  expect(ATTACH_TRACK).toContain('pl-[2px]');

  expect(ATTACH_CARD_BASE).toContain('h-[40px]');
  expect(ATTACH_CARD_IMAGE).toContain('w-[40px]');

  expect(ATTACH_ITEM_IMAGE).toContain('rounded-[8px]');
  expect(ATTACH_ITEM_IMAGE).toContain('[&>img]:w-full');
  expect(ATTACH_ITEM_IMAGE).toContain('[&>img]:h-full');
  expect(ATTACH_ITEM_IMAGE).toContain('[&>img]:object-cover');

  expect(ATTACH_GLYPH_BASE).toContain('w-[28px]');
  expect(ATTACH_GLYPH_BASE).toContain('h-[28px]');

  expect(ATTACH_REMOVE_BTN).toContain('w-[16px]');
  expect(ATTACH_REMOVE_BTN).toContain('h-[16px]');
  expect(ATTACH_REMOVE_BTN).toContain('rounded-full');
  expect(ATTACH_REMOVE_BTN).toContain('-top-[4px]');
  expect(ATTACH_REMOVE_BTN).toContain('-right-[4px]');

  expect(ATTACH_REMOVE_REST_IMAGE).toContain('opacity-');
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
  expect(html).toMatch(/<button[^>]*hidden=""[^>]*class="[^"]*\bcp-attach-page\b[^"]*\bcp-attach-prev\b[^"]*"/);
  expect(html).toMatch(/<button[^>]*hidden=""[^>]*class="[^"]*\bcp-attach-page\b[^"]*\bcp-attach-next\b[^"]*"/);
  // 图片缩略图与紧凑移除图标（10px）。
  expect(html).toContain('data-input-asset="image"');
  expect(html).toContain('<img src="data:image/png;base64,AA==" alt="" draggable="false"/>');
  expect(html).toMatch(/class="[^"]*\bcp-attach-remove\b[^"]*"[^>]*aria-label="移除 preview\.png"[^>]*><svg[^>]*width="10" height="10"/);
  // 非图片和折叠粘贴卡使用紧凑 15px 图标。
  expect(html).toMatch(/class="[^"]*\bcp-attach-glyph\b[^"]*"[^>]*><svg[^>]*width="15" height="15"/);
});
