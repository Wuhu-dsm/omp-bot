import AppKit
import OmpClient

final class ReadingDocument: NSTextView {
    private let cards = RichControls()
    var tables = [[Int]]()
    weak var theme: DesktopAppearance?

    func layoutTables() {
        cards.remove()
        guard !tables.isEmpty, let container = textContainer, let layout = layoutManager else { return }
        layout.ensureLayout(for: container)
        for rows in tables { cards.installTable(rows, in: self, start: 0, width: container.size.width) }
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        if let theme {
            cards.draw(dirtyRect, theme: theme)
            if let layoutManager, let textContainer {
                // Redraw whole spans even when just the selection or one character was invalidated.
                let area = NSRect(x: 0, y: dirtyRect.minY - textContainerOrigin.y,
                                  width: textContainer.containerSize.width, height: dirtyRect.height)
                let glyphs = layoutManager.glyphRange(forBoundingRect: area, in: textContainer)
                let range = layoutManager.characterRange(forGlyphRange: glyphs, actualGlyphRange: nil)
                InlineCode.draw(InlineCode.frames(in: self, range: range), in: dirtyRect, theme: theme)
            }
        }
        super.draw(dirtyRect)
    }

    override func writeSelection(to board: NSPasteboard, type: NSPasteboard.PasteboardType) -> Bool {
        guard !tables.isEmpty, type == .string else { return super.writeSelection(to: board, type: type) }
        let selection = attributedString().attributedSubstring(from: selectedRange())
        return selection.length > 0 && board.setString(selection.withTableTabs.string, forType: .string)
    }
}

final class ReadingDrawer: ContentDrawer, NSTextViewDelegate {
    let tabs = NSPopUpButton(frame: .zero, pullsDown: false)
    let text = ReadingDocument()
    private let scroll = NSScrollView()
    private let webStatus = caption()
    private let source: Action
    private lazy var outlineGlass = GlassHost(theme, radius: 14)
    private lazy var sourceGlass = GlassHost(theme, radius: 15)
    private let outline = NSPopUpButton(frame: .zero, pullsDown: true)
    private var headings = [NSRange]()
    private var locations = [URL]()
    private var current: URL?
    var resolveDocument: ((URL) -> URL?)?
    private var local: ((URL) -> String?)?
    private var raw = false
    private var attachmentWidth: CGFloat?
    private var columnWidth: CGFloat { max(260, bounds.width - 36) }
    private var preview: ReaderPreview?
    private var closingPage: NSImageView?
    private(set) var browser: NSView?

    init(_ theme: DesktopAppearance) {
        source = Action(theme, "显示原文", icon: "chevron.left.forwardslash.chevron.right")
        super.init(theme, subject: "预览")
        setAccessibilityLabel("阅读抽屉")
        panel.install(outlineGlass, sourceGlass, tabs, outline, source, scroll, webStatus)
        webStatus.alignment = .center
        webStatus.font = theme.font(.body)
        webStatus.textColor = theme.palette.secondary
        webStatus.isHidden = true
        tabs.isBordered = false
        tabs.font = theme.font(.bodyStrong)
        outline.font = theme.font(.label)
        tabs.setAccessibilityLabel("已打开的文档")
        tabs.target = self
        tabs.action = #selector(pick)
        outline.setAccessibilityLabel("目录")
        outline.isBordered = false
        outline.target = self
        outline.action = #selector(jump)
        text.theme = theme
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
        scroll.scrollerStyle = .overlay
        scroll.autohidesScrollers = true
        source.perform = { [weak self] in
            guard let self, let current else { return }
            raw.toggle()
            display(current)
        }
    }

    required init?(coder: NSCoder) { nil }

    override func apply() {
        super.apply()
        outlineGlass.apply(theme)
        sourceGlass.apply(theme)
        source.needsDisplay = true
        webStatus.textColor = theme.palette.secondary
        // Never navigate the WebView or re-fetch its content on a palette change.
        guard let current, presented, browser == nil, current.scheme == "local" else { return }
        let range = text.selectedRange(), offset = scroll.contentView.bounds.origin
        display(current)
        if NSMaxRange(range) <= text.string.utf16.count { text.setSelectedRange(range) }
        scroll.contentView.scroll(to: offset)
        scroll.reflectScrolledClipView(scroll.contentView)
    }

    private func label(for url: URL) -> String {
        if url.scheme == "local", url.host?.hasPrefix("picked-") == true {
            let index = locations.filter { $0.scheme == "local" && $0.host?.hasPrefix("picked-") == true }.count
            return "本地文档 \(index)"
        }
        if url.scheme == "local" && (url.host == "paste" || UUID(uuidString: url.lastPathComponent) != nil) {
            let index = locations.filter { $0.scheme == "local" && $0.host == url.host }.count
            return index > 1 ? "粘贴文本 \(index)" : "粘贴文本"
        }
        return url.lastPathComponent.isEmpty ? (url.host ?? "网页") : url.lastPathComponent
    }

    func revoke(_ url: URL) {
        if locations.contains(where: { $0.host == url.host }) {
            isHidden = true
            onClose?()
        }
    }

    func show(_ target: URL, local: @escaping (URL) -> String?) {
        guard PreviewPolicy.accept(target) else { return }
        if !presented { discardContents() }
        let url = resolveDocument?(target) ?? target
        self.local = local
        if !locations.contains(url) {
            locations.append(url)
            let title = label(for: url)
            tabs.menu?.addItem(withTitle: title, action: nil, keyEquivalent: "")
            tabs.lastItem?.toolTip = url.scheme == "local" ? title : url.absoluteString
        }
        tabs.selectItem(at: locations.firstIndex(of: url) ?? 0)
        raw = false
        present()
        display(url)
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
        guard let link = link as? URL, let local else { return true }
        if let current, current.scheme == "local", link.scheme == "local",
           !PreviewPolicy.sameDirectory(link, current) { return true }
        show(link, local: local)
        return true
    }

    private func display(_ url: URL) {
        guard let local else { return }
        preview?.close()
        preview = nil
        browser = nil
        webStatus.isHidden = true
        current = url
        let content = url.scheme == "local" ? local(url) : nil
        let html = ["html", "htm"].contains(url.pathExtension.lowercased())
        let web = url.scheme != "local" || (html && content != nil && !raw)
        scroll.isHidden = web
        source.isHidden = content == nil
        source.style = raw ? .picked : .plain
        source.identify(raw ? "显示预览" : "显示原文")
        outline.removeAllItems()
        outline.addItem(withTitle: "目录")
        headings = []
        attachmentWidth = nil
        text.tables = []
        text.string = ""
        if web {
            let host = ReaderPreview(origin: url, local: local)
            host.loadingMessage = { [weak self] message in
                self?.webStatus.stringValue = message ?? ""
                self?.webStatus.isHidden = message == nil
            }
            preview = host
            let child = host.open()
            browser = child
            installPage(child)
        } else if let content, !raw {
            let line = TranscriptLine(id: "local", role: "assistant", text: content, thinking: nil)
            let markup = ReadingMarkup(line, theme: theme, width: columnWidth, sources: [], relativeTo: url)
            let span = markup.text
            text.tables = markup.parts.compactMap { _, part in
                if case let .table(rows) = part { return rows }
                return nil
            }
            if span.string.contains("\u{fffc}") { attachmentWidth = columnWidth }
            if span.length > 0 { span.deleteCharacters(in: NSRange(location: span.length - 1, length: 1)) }
            text.textStorage?.setAttributedString(span)
            headings = markup.headings
            for row in headings {
                let title = (span.string as NSString).substring(with: row).trimmingCharacters(in: .whitespacesAndNewlines)
                outline.menu?.addItem(withTitle: title, action: nil, keyEquivalent: "")
            }
        } else {
            text.font = theme.font(raw ? .code : .label)
            text.textColor = theme.palette.ink
            text.string = content ?? "未授权或文档已失效"
        }
        outline.isHidden = headings.isEmpty
        outlineGlass.isHidden = outline.isHidden
        sourceGlass.isHidden = source.isHidden
        text.scrollRangeToVisible(NSRange(location: 0, length: 0))
        needsLayout = true
    }

    private func installPage(_ page: NSView) {
        page.wantsLayer = true
        page.layer?.cornerRadius = GlassMetrics.controlRadius
        page.layer?.cornerCurve = .continuous
        page.layer?.masksToBounds = true
        panel.addSubview(page)
    }

    func clear() {
        local = nil
        attachmentWidth = nil
        current = nil
        dismissDrawer()
        if !isHidden, let browser, !browser.isHidden, !browser.bounds.isEmpty,
           let pixels = browser.bitmapImageRepForCachingDisplay(in: browser.bounds) {
            browser.cacheDisplay(in: browser.bounds, to: pixels)
            let image = NSImage(size: browser.bounds.size)
            image.addRepresentation(pixels)
            let still = NSImageView(image: image)
            still.frame = browser.frame
            still.imageScaling = .scaleAxesIndependently
            installPage(still)
            closingPage = still
        }
        preview?.close()
        preview = nil
        browser = nil
        if isHidden { discardContents() }
    }

    override func viewDidHide() {
        super.viewDidHide()
        if !presented { discardContents() }
    }

    private func discardContents() {
        guard !locations.isEmpty else { return }
        closingPage?.removeFromSuperview()
        closingPage = nil
        text.tables = []
        text.string = ""
        tabs.removeAllItems()
        locations.removeAll()
        headings.removeAll()
        outline.removeAllItems()
    }

    override func viewDidEndLiveResize() {
        super.viewDidEndLiveResize()
        needsLayout = true
    }

    override func layout() {
        super.layout()
        let width = bounds.width
        if let attachmentWidth, attachmentWidth != columnWidth, !inLiveResize, !zooming { apply() }
        tabs.place(12, 11, width - 94, 26)
        outline.place(12, 47, 78, 26)
        source.place(width - 40, 46, 30, 30)
        outlineGlass.frame = outline.frame.insetBy(dx: -2, dy: -1)
        sourceGlass.frame = source.frame
        let top: CGFloat = source.isHidden && outline.isHidden ? 46 : 82
        scroll.place(10, top, width - 20, bounds.height - top - 12)
        text.setFrameSize(.init(width: scroll.contentSize.width, height: max(text.frame.height, scroll.contentSize.height)))
        text.layoutTables()
        webStatus.place(12, scroll.frame.midY - 11, width - 24, 22)
        browser?.frame = scroll.frame
        closingPage?.frame = scroll.frame
    }
}
