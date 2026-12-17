import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  CustomProviderModelCard,
  FetchedModelsPanel,
  formatTokenCount,
  mergeFetchedModelIntoConfig,
  parseTokenInput,
  toggleThinkingEffort,
} from '../custom-provider-model-editor';

describe('custom provider model metadata editor', () => {
  test('parses and formats token counts with K/M shorthand', () => {
    expect(parseTokenInput('1000000')).toBe(1_000_000);
    expect(parseTokenInput('1M')).toBe(1_000_000);
    expect(parseTokenInput('1.5m')).toBe(1_500_000);
    expect(parseTokenInput('256k')).toBe(256_000);
    expect(parseTokenInput('131,072')).toBe(131_072);
    expect(parseTokenInput('')).toBeUndefined();
    expect(parseTokenInput('0')).toBeUndefined();
    expect(parseTokenInput('-128k')).toBeUndefined();
    expect(parseTokenInput('abc')).toBeUndefined();

    expect(formatTokenCount(1_000_000)).toBe('1M');
    expect(formatTokenCount(1_500_000)).toBe('1.5M');
    expect(formatTokenCount(256_000)).toBe('256K');
    expect(formatTokenCount(undefined)).toBe('');
  });

  test('toggles thinking efforts in canonical order and cleans defaultLevel', () => {
    const first = toggleThinkingEffort(undefined, 'max');
    expect(first).toEqual({ efforts: ['max'] });

    const second = toggleThinkingEffort({ efforts: ['max'], defaultLevel: 'max' }, 'low');
    expect(second).toEqual({ efforts: ['low', 'max'], defaultLevel: 'max' });

    const droppedDefault = toggleThinkingEffort(second, 'max');
    expect(droppedDefault).toEqual({ efforts: ['low'] });

    const cleared = toggleThinkingEffort(droppedDefault, 'low');
    expect(cleared).toBeUndefined();
  });

  test('merges upstream metadata into existing model config while preserving api override', () => {
    const merged = mergeFetchedModelIntoConfig(
      { id: 'cn:glm-5.3-flash', api: 'openai-responses', reasoning: true },
      {
        id: 'cn:glm-5.3-flash',
        name: 'GLM-5.3-Flash',
        contextWindow: 1_000_000,
        maxTokens: 131_072,
        reasoning: true,
        reasoningDetected: true,
        thinking: { efforts: ['low', 'high', 'max'], defaultLevel: 'high', requiresEffort: true },
        input: ['text', 'image'],
      },
    );
    expect(merged).toEqual({
      id: 'cn:glm-5.3-flash',
      name: 'GLM-5.3-Flash',
      api: 'openai-responses',
      reasoning: true,
      contextWindow: 1_000_000,
      maxTokens: 131_072,
      thinking: { efforts: ['low', 'high', 'max'], defaultLevel: 'high', requiresEffort: true },
      input: ['text', 'image'],
    });
  });

  test('renders editable context window, max tokens, and thinking effort controls in Chinese', () => {
    const html = renderToStaticMarkup(
      <CustomProviderModelCard
        model={{
          id: 'cn:glm-5.3-flash',
          name: 'GLM-5.3-Flash',
          reasoning: true,
          contextWindow: 1_000_000,
          maxTokens: 131_072,
          thinking: { efforts: ['low', 'high', 'max'], defaultLevel: 'high', requiresEffort: true },
        }}
        onChange={() => {}}
        onRemove={() => {}}
      />,
    );

    expect(html).toContain('上下文窗口');
    expect(html).toContain('最大输出');
    expect(html).toContain('1000000');
    expect(html).toContain('131072');
    expect(html).toContain('支持思考');
    expect(html).toContain('不可关闭');
    expect(html).toContain('恢复默认');

    const pressedEfforts: string[] = [];
    new HTMLRewriter()
      .on('button[data-effort]', {
        element(el) {
          if (el.getAttribute('aria-pressed') === 'true') {
            pressedEfforts.push(el.getAttribute('data-effort') ?? '');
          }
        },
      })
      .transform(html);
    expect(pressedEfforts).toEqual(['low', 'high', 'max']);
  });

  test('renders fetched models with detected metadata badges and sync existing button', () => {
    const html = renderToStaticMarkup(
      <FetchedModelsPanel
        fetched={[
          {
            id: 'cn:glm-5.3-flash',
            name: 'GLM-5.3-Flash',
            contextWindow: 1_000_000,
            reasoning: true,
            reasoningDetected: true,
            thinking: { efforts: ['low', 'high', 'max'], defaultLevel: 'high' },
          },
          {
            id: 'bare-model',
            name: 'bare-model',
            reasoning: true,
          },
        ]}
        selected={new Set(['bare-model'])}
        existingIds={new Set(['cn:glm-5.3-flash'])}
        onToggle={() => {}}
        onImport={() => {}}
        onSyncExisting={() => {}}
      />,
    );

    expect(html).toContain('同步已有元数据（1）');
    expect(html).toContain('导入所选（1）');
    expect(html).toContain('1M');
    expect(html).toContain('思考：低/高/最大');
    expect(html).toContain('未返回上下文');
    expect(html).toContain('未声明思考');
  });
});
