import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { EditorActions } from '../definition-editor';

test('并发冲突时可以取消或显式重读，但不能再次提交过期定义', () => {
  const html = renderToStaticMarkup(<EditorActions label="保存更改" form={{
    busy: false, error: '子代理定义已变化，请刷新后重试。', needsRead: true,
    cancel() {}, reload() {}, async save() {},
  }} />);
  const actions: Array<{ type: string | null; cancel: boolean }> = [];
  new HTMLRewriter().on('button', { element(button) {
    actions.push({ type: button.getAttribute('type'), cancel: button.hasAttribute('data-agent-cancel') });
  } }).transform(html);
  expect(actions).toEqual([{ type: 'button', cancel: true }, { type: 'button', cancel: false }]);
});
