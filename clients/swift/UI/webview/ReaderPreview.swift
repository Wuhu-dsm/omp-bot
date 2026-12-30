import WebKit
import OmpClient

/// A local page can request only individual, explicitly granted sibling resources.
/// No filesystem mapping, host scripting or persistent site data.
@MainActor
final class ReaderPreview: NSObject, WKNavigationDelegate, WKURLSchemeHandler {
    private let origin: URL
    private let local: (URL) -> String?
    private weak var active: WKWebView?
    var loadingMessage: ((String?) -> Void)?

    init(origin: URL, local: @escaping (URL) -> String?) {
        self.origin = origin
        self.local = local
    }

    func open() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        if origin.scheme == "local" { configuration.setURLSchemeHandler(self, forURLScheme: "local") }
        let web = WKWebView(frame: .zero, configuration: configuration)
        // Keep the uncommitted, blank web canvas out of the drawer.
        web.underPageBackgroundColor = .clear
        web.isHidden = true
        loadingMessage?("正在载入网页…")
        web.navigationDelegate = self
        web.allowsLinkPreview = false
        active = web
        var request = URLRequest(url: origin, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpShouldHandleCookies = false
        web.load(request)
        return web
    }

    func close() {
        active?.stopLoading()
        active?.navigationDelegate = nil
        active?.removeFromSuperview()
        active = nil
        loadingMessage = nil
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        guard webView === active else { return }
        webView.isHidden = false
        loadingMessage?(nil)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        guard webView === active, webView.isHidden else { return }
        loadingMessage?("网页载入失败")
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard webView === active, let target = action.request.url, PreviewPolicy.accept(target),
              action.targetFrame?.isMainFrame == true, !action.shouldPerformDownload,
              action.request.httpMethod == "GET" else { decisionHandler(.cancel); return }
        let allowed = origin.scheme == "local" ? PreviewPolicy.sameDirectory(target, origin) : target.scheme != "local"
        decisionHandler(allowed ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didReceive challenge: URLAuthenticationChallenge,
                 completionHandler: @escaping @MainActor (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        completionHandler(challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
                          ? .performDefaultHandling : .cancelAuthenticationChallenge, nil)
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let types = ["css": "text/css", "html": "text/html", "htm": "text/html", "txt": "text/plain"]
        guard webView === active, let url = task.request.url, PreviewPolicy.sameDirectory(url, origin),
              let mime = types[url.pathExtension.lowercased()], let body = local(url) else {
            task.didFailWithError(URLError(.noPermissionsToReadFile)); return
        }
        // A custom scheme may ignore HTTP headers. Place the same policy before any document bytes.
        let policy = "default-src 'none'; style-src 'unsafe-inline' local:; img-src data:; base-uri 'none'; form-action 'none'"
        let prefix = mime == "text/html" ? "<meta http-equiv=\"Content-Security-Policy\" content=\"\(policy)\">" : ""
        let data = Data((prefix + body).utf8)
        task.didReceive(URLResponse(url: url, mimeType: mime, expectedContentLength: data.count, textEncodingName: "UTF-8"))
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}
