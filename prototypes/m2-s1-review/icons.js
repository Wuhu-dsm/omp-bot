/** 评审页共用的线性图标及工作台 π 标识。 */
(() => {
  const paths = {
    "chevron-right": "m9 6 6 6-6 6",
    "chevron-down": "m6 9 6 6 6-6",
    "arrow-up": "M12 20V4m-7 7 7-7 7 7",
    "arrow-down": "M12 4v16m-7-7 7 7 7-7",
    enter: "M20 5v10H4m5-5-5 5 5 5",
    check: "m5 12 4.5 4.5L19 7",
    x: "M6 6l12 12M6 18 18 6",
    copy: "M6 16H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1M11 9h8q2 0 2 2v8q0 2-2 2h-8q-2 0-2-2v-8q0-2 2-2Z",
    filter: "M3 6h18M6.5 12h11M10 18h4",
    layers: "m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5",
    search: "M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 5.2 5.2",
    clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2",
    pause: "M8 5v14M16 5v14",
    play: "M6 4.5 19 12 6 19.5Z",
    replay: "M3 4v6h6M3.5 10A8.5 8.5 0 1 1 5 17",
    like: "M7 10H4q-1.5 0-1.5 1.5v8Q2.5 21 4 21h3V10Zm0 0c3-1.4 4-4.2 4.5-7.4 2.9-.6 4.2 1.5 3.5 4.4l-.6 2H19a2.5 2.5 0 0 1 2.5 3l-1.6 7a2.7 2.7 0 0 1-2.7 2H7",
    dislike: "M17 14h3q1.5 0 1.5-1.5v-8Q21.5 3 20 3h-3v11Zm0 0c-3 1.4-4 4.2-4.5 7.4-2.9.6-4.2-1.5-3.5-4.4l.6-2H5a2.5 2.5 0 0 1-2.5-3l1.6-7A2.7 2.7 0 0 1 6.8 3H17",
    branch: "M6 8v8m0-8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5ZM6 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5ZM6 15c0-5 12-1 12-8V3m-4 4 4-4 4 4",
    back: "M20 12H4m7-7-7 7 7 7",
    file: "M5 4q0-2 2-2h7l5 5v13q0 2-2 2H7q-2 0-2-2ZM14 2v6h5M8.5 12h7m-7 4H13",
    code: "m7 7-5 5 5 5m10-10 5 5-5 5m-3-13-4 16",
    alert: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v6m0 3v.2",
    folder: "M3 7q0-2 2-2h5l2 2h7q2 0 2 2v9q0 2-2 2H5q-2 0-2-2Z",
    message: "M21 14a4 4 0 0 1-4 4h-7l-6 3v-5a4 4 0 0 1-1-3V8a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z",
    panels: "M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v6H3zM14 15h7v6h-7z",
    sidebar: "M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM9 4v16",
    sun: "M16 12a4 4 0 1 0-8 0 4 4 0 0 0 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5",
    moon: "M20.5 14a9 9 0 0 1-10.4-10.5A8.9 8.9 0 1 0 20.5 14Z",
    settings: "M9.4 3.5 10 2h4l.6 1.5 1.7.9 1.9-.2 2.1 3.5-1.2 1.6v2.1l1.6 1.3-.7 3.8-1.9.6-1.3 1.6-.1 1.9-3.7 1.2-1.3-1.3-2-.3-1.6 1-3.1-2.5.4-1.9-1-1.8-1.7-.9V10l1.7-.7 1-1.8L5 5.8l3.1-2.5Z M15.4 12a3.4 3.4 0 1 1-6.8 0 3.4 3.4 0 0 1 6.8 0Z",
    cpu: "M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
    keyboard: "M2 5h20v14H2zM6 9h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2M6 12h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2M8 15h8",
    send: "m3 4 18 8-18 8 3-8Zm3 8h15",
    terminal: "m4 6 6 6-6 6m9 0h7",
    wrap: "M3 5h18M3 10h14a4 4 0 0 1 0 8h-6m3-3-3 3 3 3M3 15h4",
    locate: "M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM12 2v4m0 12v4M2 12h4m12 0h4M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
    expand: "M9 4H4v5M15 4h5v5M4 15v5h5m11-5v5h-5",
    shrink: "M4 9h5V4m6 0v5h5M9 20v-5H4m11 5v-5h5",
    braces: "M9 3H8a2 2 0 0 0-2 2v4a3 3 0 0 1-3 3 3 3 0 0 1 3 3v4a2 2 0 0 0 2 2h1m6-18h1a2 2 0 0 1 2 2v4a3 3 0 0 0 3 3 3 3 0 0 0-3 3v4a2 2 0 0 1-2 2h-1",
    failed: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-12-3 6 6m0-6-6 6",
  };

  /** 以相同的笔画、圆角及无障碍语义绘制各模块图标。 */
  window.reviewIcon = (name, size = 16) => {
    const attrs = `width="${size}" height="${size}" aria-hidden="true"`;
    if (name === "brand") return `<svg ${attrs} viewBox="0 0 64 64" fill="url(#prism)">
      <path d="M9 13h46v9h-9v33h-9V22h-9v16h-9V22H9z"/>
      <path opacity=".65" d="M19 39h9v3h-9z"/><path opacity=".32" d="M19 43h9v2.5h-9z"/></svg>`;
    return `<svg ${attrs} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"
      stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
  };
})();
