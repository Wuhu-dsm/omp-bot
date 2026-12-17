/** 原型统一使用的细线矢量图标，保持与桌面端 lucide-react 风格一致。 */
(() => {
  const paths = {
    brand: '<path d="M3.5 5.5h13M7.2 5.5v9c0 1.1-.7 1.8-1.7 1.8M12.8 5.5v8.2c0 1.4.6 2.1 1.7 2.1" stroke="url(#prism)" stroke-width="1.85"/>',
    sidebar: '<rect x="2.5" y="3" width="15" height="14" rx="2.5"/><path d="M7.5 3v14"/>',
    search: '<circle cx="9" cy="9" r="5.5"/><path d="M13.2 13.2 17 17"/>',
    sun: '<circle cx="10" cy="10" r="3.4"/><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4"/>',
    moon: '<path d="M15.8 11.9A6.5 6.5 0 0 1 8.1 4.2a6.5 6.5 0 1 0 7.7 7.7Z"/>',
    plus: '<path d="M10 4v12M4 10h12"/>',
    folder: '<path d="M2.5 5.5A1.8 1.8 0 0 1 4.3 3.7h3.2l1.6 1.7h6.6a1.8 1.8 0 0 1 1.8 1.8v7.3a1.8 1.8 0 0 1-1.8 1.8H4.3a1.8 1.8 0 0 1-1.8-1.8v-9Z"/>',
    settings: '<circle cx="10" cy="10" r="2.7"/><path d="M10 2.6v1.8M10 15.6v1.8M2.6 10h1.8M15.6 10h1.8M4.8 4.8l1.3 1.3M13.9 13.9l1.3 1.3M15.2 4.8l-1.3 1.3M6.1 13.9l-1.3 1.3"/>',
    chart: '<path d="M3 16.5h14M5.5 13V9.5M10 13V5.5M14.5 13V7.8"/>',
    refresh: '<path d="M16.5 10a6.5 6.5 0 1 1-1.7-4.4M16.5 3.6v3.2h-3.2"/>',
    close: '<path d="M5 5l10 10M15 5 5 15"/>',
    memory: '<rect x="3" y="5.5" width="14" height="9" rx="2"/><path d="M6.5 8.5v3M10 8.5v3M13.5 8.5v3"/>',
    sliders: '<path d="M4 6h12M4 10h12M4 14h12"/><circle cx="7.5" cy="6" r="1.5" fill="var(--surface-popover)"/><circle cx="13" cy="10" r="1.5" fill="var(--surface-popover)"/><circle cx="9" cy="14" r="1.5" fill="var(--surface-popover)"/>',
    palette: '<circle cx="10" cy="10" r="7"/><circle cx="7.3" cy="8.5" r="1" fill="currentColor"/><circle cx="10.2" cy="6.8" r="1" fill="currentColor"/><circle cx="13" cy="8.8" r="1" fill="currentColor"/>',
    keyboard: '<rect x="2.5" y="5" width="15" height="10" rx="2"/><path d="M5.5 8.5h1M8.5 8.5h1M11.5 8.5h1M14.5 8.5h0M6.5 12h7"/>',
    key: '<circle cx="7.5" cy="10" r="3.2"/><path d="M10.5 10H17M14.5 10v2.5M16.8 10v2"/>',
    boxes: '<path d="M10 3 16.5 6.5v7L10 17l-6.5-3.5v-7L10 3Z"/><path d="M10 10 16.5 6.5M10 10 3.5 6.5M10 10v7"/>',
    monitor: '<rect x="2.5" y="3.5" width="15" height="10.5" rx="2"/><path d="M7 16.5h6M10 14v2.5"/>',
    sparkle: '<path d="M10 2.5 11.8 8.2 17.5 10l-5.7 1.8L10 17.5l-1.8-5.7L2.5 10l5.7-1.8L10 2.5Z"/>',
    back: '<path d="M12.5 5 7.5 10l5 5"/>',
  };

  window.protoIcon = (name, size = 16) =>
    `<svg viewBox="0 0 20 20" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ''}</svg>`;
})();
