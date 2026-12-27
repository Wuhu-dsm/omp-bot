//! Monochrome 24-unit strokes shared by conversation controls. Rune supplies the current ink.
use rune::Icon;

macro_rules! symbol {
    ($id:ident, $name:literal, $shape:literal) => {
        pub(in crate::shell) static $id: Icon = Icon {
            name: concat!("conversation-", $name),
            view: 24.,
            body: concat!(
                r#"<g fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">"#,
                $shape,
                "</g>"
            ),
        };
    };
}

symbol!(
    AGENTS,
    "agents",
    r#"<path d="M12 2.7v4H6.7v2.6H4v8h2.7V20h10.6v-2.7H20v-8h-2.7V6.7H12M1 12v2.7M23 12v2.7M9.3 12v2.7M14.7 12v2.7"/>"#
);
symbol!(ARROW_RIGHT, "arrow-right", r#"<path d="M4 12h16m-7-7 7 7-7 7"/>"#);
symbol!(ARROW_UP, "arrow-up", r#"<path d="M12 20V4m-8 8 8-8 8 8"/>"#);
symbol!(BOLT, "bolt", r#"<path d="M14 2 4 14h7l-1 8 10-12h-7z"/>"#);
symbol!(BOX, "box", r#"<path d="M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10"/>"#);
symbol!(
    BRAIN,
    "brain",
    r#"<path d="M12 6a3.5 3.5 0 0 0-7-1 4 4 0 0 0-2 6.8A4 4 0 0 0 5 19a3.6 3.6 0 0 0 7-.8V6a3.5 3.5 0 0 1 7-1 4 4 0 0 1 2 6.8 4 4 0 0 1-2 7.2 3.6 3.6 0 0 1-7-.8M5 5l1 2M3 12l2-1m0 8 1-3M19 5l-1 2m3 5-2-1m0 8-1-3M12 9l-3-1m3 6 3-2"/>"#
);
symbol!(BULB, "bulb", r#"<path d="M9 14c0-3-3-3.5-3-7a6 6 0 1 1 12 0c0 3.5-3 4-3 7m-6 3h6m-5 4h4"/>"#);
symbol!(
    CHART,
    "chart",
    r#"<path d="M3 3v18h18M6 15l5-6 4 3 6-8"/><circle cx="11" cy="9" r="1"/><circle cx="15" cy="12" r="1"/>"#
);
symbol!(CHAT, "chat", r#"<path d="M4 5h16q2 0 2 2v9q0 2-2 2H9l-5 4v-4H4q-2 0-2-2V7q0-2 2-2Z"/>"#);
symbol!(CHECK, "check", r#"<path d="M4 12l5 5L20 6"/>"#);
symbol!(CHEVRON_DOWN, "chevron-down", r#"<path d="M6 9l6 6 6-6"/>"#);
symbol!(CHEVRON_LEFT, "chevron-left", r#"<path d="M15 6l-6 6 6 6"/>"#);
symbol!(CLOCK, "clock", r#"<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>"#);
symbol!(CODE, "code", r#"<path d="m8 6-6 6 6 6m8-12 6 6-6 6"/>"#);
symbol!(
    COPY,
    "copy",
    r#"<path d="M10 8h10q2 0 2 2v10q0 2-2 2H10q-2 0-2-2V10q0-2 2-2M4 16q-2 0-2-2V4q0-2 2-2h10q2 0 2 2"/>"#
);
symbol!(
    CPU,
    "cpu",
    r#"<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4M18 9h4m-4 6h4"/>"#
);
symbol!(
    CYCLE,
    "cycle",
    r#"<path d="M12 12C9 7 7 6 5.5 6a5.5 5.5 0 0 0 0 11C10 17 14 6 18.5 6a5.5 5.5 0 0 1 0 11c-2.5 0-4-2-6.5-5"/>"#
);
symbol!(
    DRAWER,
    "drawer",
    r#"<path d="M5.7 3.75h12.6q2.7 0 2.7 2.7v11.1q0 2.7-2.7 2.7H5.7q-2.7 0-2.7-2.7V6.45q0-2.7 2.7-2.7M14.25 3.75v16.5"/>"#
);
symbol!(
    ERASER,
    "eraser",
    r#"<path d="m6 19-3-3a2 2 0 0 1 0-3L13 3a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3L11 21H8zm1-9 8 8m-6 3h13"/>"#
);
symbol!(EXPAND, "expand", r#"<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>"#);
symbol!(
    EXTERNAL,
    "external",
    r#"<path d="M14 4h6v6M20 4l-9 9M10 6H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/>"#
);
symbol!(EYE, "eye", r#"<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>"#);
symbol!(FILE_TEXT, "file-text", r#"<path d="M5 2h10l5 5v15H5zM14 2v6h6m-12 3h9m-9 4h9m-9 4h6"/>"#);
symbol!(FOLDER, "folder", r#"<path d="M3 5Q3 3 5 3h5l3 3h7q2 0 2 2v11q0 2-2 2H5q-2 0-2-2z"/>"#);
symbol!(
    FOLDER_PLUS,
    "folder-plus",
    r#"<path d="M3 5Q3 3 5 3h5l3 3h7q2 0 2 2v11q0 2-2 2H5q-2 0-2-2zM12 10v7m-3.5-3.5h7"/>"#
);
symbol!(GAUGE, "gauge", r#"<path d="M6 20a10 10 0 1 1 12 0M12 13l5-5"/><circle cx="12" cy="13" r="1.5"/>"#);
symbol!(
    GIT_BRANCH,
    "git-branch",
    r#"<path d="M7 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0M23 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0M15 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0M4 8q0 4 8 4t8-4M12 12v4"/>"#
);
symbol!(
    GLOBE,
    "globe",
    r#"<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>"#
);
symbol!(
    GROUP,
    "group",
    r#"<circle cx="9" cy="7" r="3.5"/><path d="M2 20v-1a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v1M16 4a3.5 3.5 0 0 1 0 7m2 3a5 5 0 0 1 4 5v1"/>"#
);
symbol!(
    HOST,
    "host",
    r#"<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>"#
);
symbol!(
    IMAGE,
    "image",
    r#"<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-6 6-2-2-5 5"/>"#
);
symbol!(
    LAYERS,
    "layers",
    r#"<path d="M2.7 8 12 2.7 21.3 8 12 13.3zM2.7 12l9.3 5.3 9.3-5.3M2.7 16l9.3 5.3 9.3-5.3"/>"#
);
symbol!(
    LINK,
    "link",
    r#"<path d="M10 14a4 4 0 0 1 0-5.6l3-3a4 4 0 0 1 5.6 5.6l-1.5 1.5M14 10a4 4 0 0 1 0 5.6l-3 3a4 4 0 0 1-5.6-5.6L7 12.5"/>"#
);
symbol!(
    LOCK,
    "lock",
    r#"<path d="M6 10h12q2 0 2 2v8q0 2-2 2H6q-2 0-2-2v-8q0-2 2-2M7 10V7a5 5 0 0 1 10 0v3M12 15v2"/>"#
);
symbol!(
    MEMORY,
    "memory",
    r#"<path d="M3 4h18q1 0 1 1v10h-2v4H4v-4H2V5q0-1 1-1M6 8v3M10 8v3M14 8v3M18 8v3M4 15h16M8 15v4M12 15v4M16 15v4"/>"#
);
symbol!(MIC, "mic", r#"<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/>"#);
symbol!(
    OVERVIEW,
    "overview",
    r#"<path d="M6 3h12q2 0 2 2v14q0 2-2 2H6q-2 0-2-2V5q0-2 2-2M8 8h8M8 12h8M8 16h5"/>"#
);
symbol!(PENCIL, "pencil", r#"<path d="M14 5l5 5M4 15L16.5 2.5a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L9 20l-7 2z"/>"#);
symbol!(PIN, "pin", r#"<path d="M6 3h12l-2 4v4l3 3v1H5v-1l3-3V7zm6 12v6"/>"#);
symbol!(PLUS, "plus", r#"<path d="M4 12h16M12 4v16"/>"#);
symbol!(
    REFRESH,
    "refresh",
    r#"<path d="M20 6v5h-5M4 18v-5h5M5.5 9A7.5 7.5 0 0 1 18.5 6.8L20 11M18.5 15A7.5 7.5 0 0 1 5.5 17.2L4 13"/>"#
);
symbol!(SEARCH, "search", r#"<path d="M17.6 10.8a6.8 6.8 0 1 1-13.6 0 6.8 6.8 0 0 1 13.6 0M16 16l5 5"/>"#);
symbol!(
    SETTINGS,
    "settings",
    r#"<path d="M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2.5M12 19.5V22M2 12h2.5m15 0H22M5 5l1.7 1.7M17.3 17.3 19 19M19 5l-1.7 1.7M6.7 17.3 5 19"/>"#
);
symbol!(
    SHIELD_CHECK,
    "shield-check",
    r#"<path d="M12 2Q8 5 4 5v7q0 6 8 10 8-4 8-10V5q-4 0-8-3M8.5 12l2.5 2.5 5-5"/>"#
);
symbol!(SPARK, "spark", r#"<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"/>"#);
symbol!(STOP, "stop", r#"<rect x="6" y="6" width="12" height="12" rx="2"/>"#);
symbol!(SWAP, "swap", r#"<path d="M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4"/>"#);
symbol!(TERMINAL, "terminal", r#"<path d="M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2M7 8l4 4-4 4m6 0h4"/>"#);
symbol!(TRASH, "trash", r#"<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>"#);
symbol!(
    TREE,
    "tree",
    r#"<circle cx="6" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M6 8v8m12-8c0 6-12 2-12 8"/>"#
);
symbol!(WARNING, "warning", r#"<path d="M12 3L2 21h20zM12 9v5m0 3v.3"/>"#);
symbol!(WAVE, "wave", r#"<path d="M3 11v2m4-6v10m5-15v20m5-15v10m4-6v2"/>"#);
