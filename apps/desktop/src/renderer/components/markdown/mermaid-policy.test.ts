import { expect, test } from 'bun:test';
import { isOfflineDiagram } from './mermaid-policy';

test('允许本地流程图、关系图和时序图，但拒绝授权、资源与全局样式', () => {
  expect(isOfflineDiagram('flowchart LR\n A[开始] --> B[完成]')).toBe(true);
  expect(isOfflineDiagram('sequenceDiagram\n A->>B: 请求\n B-->>A: 完成')).toBe(true);
  const actions = [
    '---\nconfig:\n  securityLevel: loose\n---\nflowchart LR\n A --> B',
    '%%{init: {"themeCSS":"* { background: red }"}}%%\nflowchart LR\n A --> B',
    'flowchart LR; A --> B; click A call fn()',
    'flowchart LR\n A@{ img: "asset.svg" }',
    'flowchart LR\n A@{ "\\u0069mg": "asset.svg" }',
    'sequenceDiagram\n participant A@{ "icon": "asset.svg" }\n A->>B: 请求',
    'flowchart LR\n A["<img src=x>"]',
    'flowchart LR\n A["`[说明](help.html)`"]',
    'flowchart LR\n style A fill:URL (asset.svg)',
    'flowchart LR\n classDef a fill:red;} body { opacity: 0',
    'stateDiagram-v2\n link A "https://example.invalid/"',
    'flowchart LR\n A["`![图](asset.svg)`"]',
  ];
  for (const source of actions) expect(isOfflineDiagram(source)).toBe(false);
});
