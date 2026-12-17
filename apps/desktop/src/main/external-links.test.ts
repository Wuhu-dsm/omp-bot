import { expect, test } from 'bun:test';
import { safeExternalUrl } from './external-links';

test('仅允许合法 http/https/mailto 外链并拒绝凭据、危险协议与沙箱预览页来源', () => {
  expect(safeExternalUrl('https://github.com/Wuhu-dsm/omp-bot')).toBe('https://github.com/Wuhu-dsm/omp-bot');
  expect(safeExternalUrl('http://localhost:3000/docs')).toBe('http://localhost:3000/docs');
  expect(safeExternalUrl('mailto:dev@example.com')).toBe('mailto:dev@example.com');

  expect(safeExternalUrl('https://user:pass@example.com/')).toBeUndefined();
  expect(safeExternalUrl('file:///C:/Windows/System32/calc.exe')).toBeUndefined();
  expect(safeExternalUrl('javascript:alert(1)')).toBeUndefined();
  expect(safeExternalUrl('data:text/html,<script>alert(1)</script>')).toBeUndefined();
  expect(safeExternalUrl('omp-page://abc/')).toBeUndefined();
  expect(safeExternalUrl('https://example.com\nX-Injected: 1')).toBeUndefined();
  expect(safeExternalUrl('https://example.com', 'omp-page://12345/')).toBeUndefined();
  expect(safeExternalUrl('https://example.com', 'file:///app/index.html')).toBe('https://example.com/');
});
