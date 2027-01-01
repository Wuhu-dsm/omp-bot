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

private final class ReadingMenuButton: NSPopUpButton {
    override func resetCursorRects() {
        super.resetCursorRects()
        if isEnabled { addCursorRect(visibleRect, cursor: .pointingHand) }
    }
}

final class ReadingDrawer: ContentDrawer, NSTextViewDelegate {
    let tabs: NSPopUpButton = ReadingMenuButton(frame: .zero, pullsDown: false)
    let text = ReadingDocument()
    let resultPaper: ToolResultPaper
    private let documentArea = Plane()
    private let scroll = NSScrollView()
    private let webStatus = caption()
    private let resultTitle = caption()
    private let headerRule = Plane()
    private let resultBack, resultCopy: Action
    private let source: Action
    private let outline = ReadingMenuButton(frame: .zero, pullsDown: true)
    private var headings = [NSRange]()
    private var locations = [URL]()
    private var current: URL?
    var resolveDocument: ((URL) -> URL?)?
    private var local: ((URL) -> String?)?
    private var raw = false
    private var attachmentWidth: CGFloat?
    private var inset: CGFloat { bounds.width >= 440 ? 24 : 16 }
    private var columnWidth: CGFloat { max(220, bounds.width - 2 * inset - 12) }
    private var documentIsWebpage: Bool {
        guard let current else { return false }
        return current.scheme != "local" || ["html", "htm"].contains(current.pathExtension.lowercased())
    }
    private var preview: ReaderPreview?
    private var closingPage: NSImageView?
    private(set) var browser: NSView?
    private weak var documentFocus: NSView?
    var readerFocus: NSView { resultPaper.result != nil ? resultPaper.text : (browser ?? text) }

    init(_ theme: DesktopAppearance) {
        source = Action(theme, "显示原文")
        resultPaper = ToolResultPaper(theme)
        resultBack = Action(theme, "返回预览", icon: "arrow.left")
        resultCopy = Action(theme, "复制工具输出")
        super.init(theme, subject: "预览")
        source.image = NianGaoIcon.code.image(theme, size: 18)
        resultCopy.image = NianGaoIcon.copy.image(theme, size: 17)
        resultTitle.font = theme.font(.title)
        resultTitle.lineBreakMode = .byTruncatingMiddle
        resultBack.perform = { [weak self] in _ = self?.backFromResult() }
        resultCopy.perform = { [weak resultPaper] in resultPaper?.copyResult() }
        setAccessibilityLabel("阅读抽屉")
        documentArea.install(tabs, outline, source, scroll, webStatus)
        panel.install(documentArea, resultTitle, resultPaper, headerRule)
        install(resultBack, resultCopy)
        headerRule.wantsLayer = true
        headerRule.passesClicks = true
        headerRule.setAccessibilityHidden(true)
        clearResult()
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
        source.needsDisplay = true
        let palette = theme.palette
        webStatus.textColor = palette.secondary
        resultTitle.textColor = palette.ink
        headerRule.layer?.backgroundColor = palette.line.cgColor
        resultBack.needsDisplay = true
        resultCopy.needsDisplay = true
        if let result = resultPaper.result {
            resultPaper.show(result)
            return
        }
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
        clearResult()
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

    func show(_ result: ToolReadingResult) {
        if !presented { discardContents() }
        if resultPaper.result == nil, let responder = window?.firstResponder as? NSView,
           responder.isDescendant(of: documentArea) {
            documentFocus = responder
        }
        resultPaper.show(result)
        resultTitle.stringValue = result.title
        resultTitle.isHidden = false
        resultPaper.isHidden = false
        resultBack.isHidden = current == nil
        resultCopy.isHidden = result.output.isEmpty
        documentArea.isHidden = true
        if !presented { present() }
        needsLayout = true
    }

    @discardableResult
    func backFromResult() -> Bool {
        guard resultPaper.result != nil, current != nil else { return false }
        let responder = documentFocus
        clearResult()
        apply()
        needsLayout = true
        window?.makeFirstResponder(responder ?? readerFocus)
        return true
    }

    private func clearResult() {
        documentFocus = nil
        resultPaper.clear()
        resultTitle.isHidden = true
        resultPaper.isHidden = true
        resultBack.isHidden = true
        resultCopy.isHidden = true
        documentArea.isHidden = false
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
            text.font = theme.font(raw ? .code : .readingBody)
            text.textColor = theme.palette.ink
            text.string = content ?? "未授权或文档已失效"
        }
        outline.isHidden = headings.isEmpty
        text.scrollRangeToVisible(NSRange(location: 0, length: 0))
        needsLayout = true
    }

    private func installPage(_ page: NSView) {
        page.wantsLayer = true
        page.layer?.cornerRadius = DesktopMetrics.controlRadius
        page.layer?.cornerCurve = .continuous
        page.layer?.masksToBounds = true
        documentArea.addSubview(page)
    }

    func clear() {
        local = nil
        attachmentWidth = nil
        dismissDrawer()
        if !isHidden, let browser, !browser.isHiddenOrHasHiddenAncestor, !browser.bounds.isEmpty,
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
        clearResult()
        current = nil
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

    override func sideWidth(in width: CGFloat, available: CGFloat) -> CGFloat {
        if !documentIsWebpage && (current != nil || resultPaper.result == nil) {
            return super.sideWidth(in: width, available: available)
        }
        guard available >= 835, width >= 710 else { return 0 }
        let preferred = documentIsWebpage ? (available * 0.56).rounded() : max(465, (available * 0.455).rounded())
        return min(preferred, width - 365)
    }

    override func layout() {
        super.layout()
        let width = bounds.width
        let top: CGFloat = 60
        let left: CGFloat = resultBack.isHidden ? 12 : 48
        let leadingZoom = resultPaper.result != nil || documentIsWebpage
        if leadingZoom { zoom.place(left, 14, 32, 32) }
        headerRule.place(0, top - 1, width, 1)
        let titleX = left + (leadingZoom && !zoom.isHidden ? 39 : 6)
        if resultPaper.result != nil {
            resultBack.place(12, 14, 32, 32)
            resultCopy.place(width - 79, 14, 32, 32)
            resultTitle.placeLine(x: titleX, centerY: 30, width: width - titleX - (resultCopy.isHidden ? 52 : 92))
            resultPaper.place(inset, top, width - 2 * inset, bounds.height - top)
            return
        }
        documentArea.frame = bounds
        if let attachmentWidth, attachmentWidth != columnWidth, !inLiveResize, !zooming { apply() }
        let trailing: CGFloat = leadingZoom || zoom.isHidden ? 44 : 79
        let sourceX = width - trailing - (source.isHidden ? 0 : 35)
        let outlineX = sourceX - (outline.isHidden ? 0 : 78)
        tabs.place(titleX, 16, outlineX - titleX - 5, 27)
        outline.place(outlineX, 16, 78, 27)
        source.place(sourceX, 14, 32, 32)
        scroll.place(inset, top, width - 2 * inset, bounds.height - top)
        text.setFrameSize(.init(width: scroll.contentSize.width, height: max(text.frame.height, scroll.contentSize.height)))
        text.layoutTables()
        webStatus.place(12, scroll.frame.midY - 11, width - 24, 22)
        browser?.frame = scroll.frame
        closingPage?.frame = scroll.frame
    }
}
