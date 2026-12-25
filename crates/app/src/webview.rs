//! M2.5 isolated WebView2 boundary placeholder.
//!
//! No WebView2 COM bindings, `wry`, `webview2-com`, or `webview2-sys` dependencies are linked in
//! `dev4.0` foundation. All rich/HTML preview surfaces remain isolated behind this module boundary.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WebViewIsolationState {
    Disabled,
    PlaceholderReady,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IsolatedPreviewRequest {
    pub window_id: String,
    pub root_id: String,
    pub sanitized_url: String,
}

pub trait WebViewHostBoundary: Send + Sync {
    fn state(&self) -> WebViewIsolationState;
    fn close_for_window(&mut self, window_id: &str);
}

#[derive(Debug, Default)]
pub struct NoopWebViewHost;

impl WebViewHostBoundary for NoopWebViewHost {
    fn state(&self) -> WebViewIsolationState {
        WebViewIsolationState::Disabled
    }

    fn close_for_window(&mut self, _window_id: &str) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noop_webview_host_stays_disabled() {
        let mut host = NoopWebViewHost;
        assert_eq!(host.state(), WebViewIsolationState::Disabled);
        host.close_for_window("win-1");
        assert_eq!(host.state(), WebViewIsolationState::Disabled);
    }
}
