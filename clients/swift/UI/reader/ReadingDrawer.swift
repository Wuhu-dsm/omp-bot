import AppKit
import OmpClient

final class ReadingDrawer: Plane, NSTextViewDelegate {
    let tabs = NSPopUpButton(frame: .zero, pullsDown: false)
    let text = NSTextView()
    private let scroll = NSScrollView()
    private let theme: DesktopAppearance
    private let panel: Panel
    private let source: Action
    private let zoom: Action
    private let close: Action
    private let outline = NSPopUpButton(frame: .zero, pullsDown: true)
    private var headings = [NSRange]()
    private var locations = [URL]()
    private var current: URL?
    private var local: ((URL) -> String?)?
    private var raw = false
    private(set) var expanded = false
    private var preview: ReaderPreview?
    private(set) var browser: NSView?
    var onClose: (() -> Void)?
    var onChange: (() -> Void)?

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        panel = Panel(theme, .right)
        source = Action(theme, "显示原文", icon: "chevron.left.forwardslash.chevron.right")
        zoom = Action(theme, "放大预览", icon: "arrow.up.left.and.arrow.down.right")
        close = Action(theme, "关闭阅读", icon: "xmark")
        super.init(frame: .zero)
        setAccessibilityLabel("阅读抽屉")
        isHidden = true
        addSubview(panel)
        panel.install(tabs, outline, source, zoom, close, scroll)
        tabs.setAccessibilityLabel("已打开的文档")
        tabs.target = self
        tabs.action = #selector(pick)
        outline.setAccessibilityLabel("目录")
        outline.target = self
        outline.action = #selector(jump)
        text.delegate = self
        text.isEditable = false
        text.isSelectable = true
        text.drawsBackground = false
        text.textContainerInset = .init(width: 6, height: 8)
        text.isVerticallyResizable = true
        text.isHorizontallyResizable = false
        text.autoresizingMask = [.width]
        text.textContainer?.widthTracksTextView = true
        scroll.drawsBackground = false
        scroll.documentView = text
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        close.perform = { [weak self] in self?.onClose?() }
        source.perform = { [weak self] in
            guard let self, let current else { return }
            raw.toggle()
            display(current)
        }
        zoom.perform = { [weak self] in
            guard let self else { return }
            expanded.toggle()
            zoom.identify(expanded ? "还原预览" : "放大预览")
            onChange?()
        }
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        panel.apply()
        [source, zoom, close].forEach { $0.needsDisplay = true }
        // Never navigate the WebView or re-fetch its content on a palette change.
        guard let current, !isHidden, browser == nil, current.scheme == "local" else { return }
        let range = text.selectedRange(), offset = scroll.contentView.bounds.origin
        display(current)
        if NSMaxRange(range) <= text.string.utf16.count { text.setSelectedRange(range) }
        scroll.contentView.scroll(to: offset)
        scroll.reflectScrolledClipView(scroll.contentView)
    }

    private func label(for url: URL) -> String {
        if url.scheme == "local" && (url.host == "paste" || UUID(uuidString: url.lastPathComponent) != nil) {
            let index = locations.filter { $0.scheme == "local" && $0.host == url.host }.count
            return index > 1 ? "粘贴文本 \(index)" : "粘贴文本"
        }
        return url.lastPathComponent.isEmpty ? (url.host ?? "网页") : url.lastPathComponent
    }

    func show(_ url: URL, local: @escaping (URL) -> String?) {
        guard PreviewPolicy.accept(url) else { return }
        self.local = local
        if !locations.contains(url) {
            locations.append(url)
            let title = label(for: url)
            tabs.menu?.addItem(withTitle: title, action: nil, keyEquivalent: "")
            tabs.lastItem?.toolTip = url.scheme == "local" ? title : url.absoluteString
        }
        tabs.selectItem(at: locations.firstIndex(of: url) ?? 0)
        raw = false
        isHidden = false
        display(url)
        if theme.animatesControls {
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.duration = GlassMotion.panelDuration
            fade.fromValue = 0
            fade.toValue = 1
            panel.layer?.add(fade, forKey: "open")
        }
    }

    @objc private func pick() {
        guard locations.indices.contains(tabs.indexOfSelectedItem) else { return }
        raw = false
        display(locations[tabs.indexOfSelectedItem])
    }

    @objc private func jump() {
        let i = outline.indexOfSelectedItem - 1
        guard headings.indices.contains(i) else { return }
        text.scrollRangeToVisible(headings[i])
        text.setSelectedRange(headings[i])
    }

    func textView(_ textView: NSTextView, clickedOnLink link: Any, at charIndex: Int) -> Bool {
        if let link = link as? URL, let local { show(link, local: local) }
        return true
    }

    private func display(_ url: URL) {
        guard let local else { return }
        preview?.close()
        preview = nil
        browser = nil
        current = url
        let content = url.scheme == "local" ? local(url) : nil
        let html = ["html", "htm"].contains(url.pathExtension.lowercased())
        let web = url.scheme != "local" || (html && content != nil && !raw)
        scroll.isHidden = web
        source.isEnabled = content != nil
        source.style = raw ? .picked : .plain
        source.identify(raw ? "显示预览" : "显示原文")
        outline.removeAllItems()
        outline.addItem(withTitle: "目录")
        headings = []
        text.string = ""
        if web {
            let host = ReaderPreview(origin: url, local: local)
            preview = host
            let child = host.open()
            browser = child
            panel.addSubview(child)
        } else if let content, !raw {
            let line = TranscriptLine(id: "local", role: "assistant", text: content, thinking: nil)
            let span = ReadingMarkup(line, theme: theme, width: max(260, bounds.width - 36), sources: [],
                                     relativeTo: url).text
            if span.length > 0 { span.deleteCharacters(in: NSRange(location: span.length - 1, length: 1)) }
            text.textStorage?.setAttributedString(span)
            span.enumerateAttribute(.font, in: NSRange(location: 0, length: span.length)) { value, range, _ in
                guard let font = value as? NSFont, font.pointSize >= 15 else { return }
                let row = (span.string as NSString).paragraphRange(for: range)
                if headings.last == row { return }
                headings.append(row)
                let title = (span.string as NSString).substring(with: row).trimmingCharacters(in: .whitespacesAndNewlines)
                outline.menu?.addItem(withTitle: title, action: nil, keyEquivalent: "")
            }
        } else {
            text.font = theme.font(13, mono: raw)
            text.textColor = theme.palette.ink
            text.string = content ?? "未授权或文档已失效"
        }
        outline.isEnabled = !headings.isEmpty
        text.scrollRangeToVisible(NSRange(location: 0, length: 0))
        needsLayout = true
    }

    func clear() {
        preview?.close()
        preview = nil
        browser = nil
        local = nil
        current = nil
        text.string = ""
        tabs.removeAllItems()
        locations.removeAll()
        headings.removeAll()
        outline.removeAllItems()
        zoom.identify("放大预览")
        expanded = false
        isHidden = true
    }

    override func layout() {
        super.layout()
        let width = bounds.width
        panel.frame = bounds
        tabs.place(12, 12, width - 202, 26)
        outline.place(width - 185, 12, 78, 26)
        source.place(width - 104, 9, 30, 30)
        zoom.place(width - 73, 9, 30, 30)
        close.place(width - 42, 9, 30, 30)
        scroll.place(10, 46, width - 20, bounds.height - 58)
        text.setFrameSize(.init(width: scroll.contentSize.width, height: max(text.frame.height, scroll.contentSize.height)))
        browser?.frame = scroll.frame
    }
}
