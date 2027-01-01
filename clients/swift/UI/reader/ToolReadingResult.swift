import AppKit
import OmpClient
import SwiftUI

struct ToolReadingResult: Equatable {
    let entry, title, output: String
    var category: BlockCategory? = nil
    var images: [Data] = []
    var selection: NSRange? = nil
}

/// The line numbers are drawn beside the selectable text. They never become
/// part of the result, even when a long logical line wraps onto several rows.
@MainActor
private final class ToolResultDocument: NSTextView {
    private let contents = NSTextStorage()
    var ink: NSColor = .secondaryLabelColor
    private var numbers = [Int: Int]()
    private let gutterFont = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .regular)

    init() {
        // The gutter uses TextKit 1 line fragments. Wire the stack before the
        // view lays out, instead of asking a TextKit 2 view to switch in draw().
        let manager = NSLayoutManager()
        let container = NSTextContainer()
        contents.addLayoutManager(manager)
        manager.addTextContainer(container)
        super.init(frame: .zero, textContainer: container)
    }

    required init?(coder: NSCoder) { nil }

    func number(_ text: String) {
        let source = text as NSString
        numbers.removeAll(keepingCapacity: true)
        var offset = 0
        while offset < source.length {
            numbers[offset] = numbers.count + 1
            offset = NSMaxRange(source.lineRange(for: NSRange(location: offset, length: 0)))
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        // NSTextView clips its drawing to the text column. Keep that clip
        // local to the body so the numbers can paint in the inset.
        NSGraphicsContext.saveGraphicsState()
        super.draw(dirtyRect)
        NSGraphicsContext.restoreGraphicsState()
        guard let manager = layoutManager, let container = textContainer else { return }
        let origin = textContainerOrigin
        let area = NSRect(x: 0, y: dirtyRect.minY - origin.y,
                          width: container.containerSize.width, height: dirtyRect.height)
        manager.ensureLayout(forBoundingRect: area, in: container)
        let glyphs = manager.glyphRange(forBoundingRect: area, in: container)
        let attrs: [NSAttributedString.Key: Any] = [.font: gutterFont, .foregroundColor: ink]
        manager.enumerateLineFragments(forGlyphRange: glyphs) { rect, _, _, range, _ in
            guard range.length > 0, let number = self.numbers[manager.characterIndexForGlyph(at: range.location)] else {
                return
            }
            let label = NSAttributedString(string: String(number), attributes: attrs)
            let size = label.size()
            label.draw(at: NSPoint(x: origin.x - size.width - 9, y: origin.y + rect.midY - size.height / 2))
        }
    }
}

@MainActor
final class ToolResultPaper: NSScrollView {
    private let code = ToolResultDocument()
    private let theme: DesktopAppearance
    private var images = [NSImage]()
    private var imageWidth: CGFloat = 0
    private var colors: (dark: Bool, contrast: Bool)?
    private(set) var result: ToolReadingResult?
    var text: NSTextView { code }

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        super.init(frame: .zero)
        borderType = .noBorder
        hasVerticalScroller = true
        scrollerStyle = .overlay
        autohidesScrollers = true
        code.isEditable = false
        code.isSelectable = true
        code.usesFindPanel = true
        code.drawsBackground = false
        code.isVerticallyResizable = true
        code.isHorizontallyResizable = false
        code.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        code.autoresizingMask = [.width]
        code.textContainerInset = NSSize(width: 39, height: 9)
        code.textContainer?.widthTracksTextView = true
        code.textContainer?.heightTracksTextView = false
        code.setAccessibilityLabel("工具输出")
        documentView = code
    }

    required init?(coder: NSCoder) { nil }

    func show(_ next: ToolReadingResult) {
        if result != next {
            let sameEntry = result?.entry == next.entry
            result = next
            images = next.images.compactMap { NSImage(data: $0) }
            render(preservePosition: sameEntry)
            let raw = next.output as NSString
            if let requested = next.selection, requested.location != NSNotFound,
               NSMaxRange(requested) <= raw.length {
                var visible = requested
                if next.output.contains("\u{1b}[") {
                    // Existing ANSI styling drops control escapes. Measure both
                    // edges after that same projection so search stays precise.
                    let head = CodeStyle.attributed(raw.substring(to: requested.location),
                                                    language: "text", theme: theme).length
                    let end = CodeStyle.attributed(raw.substring(to: NSMaxRange(requested)),
                                                   language: "text", theme: theme).length
                    visible = NSRange(location: min(head, end), length: max(0, end - head))
                }
                if NSMaxRange(visible) <= code.string.utf16.count {
                    code.setSelectedRange(visible)
                    code.scrollRangeToVisible(visible)
                }
            }
        } else if colors?.dark != theme.isDark || colors?.contrast != theme.palette.highContrast {
            render(preservePosition: true)
        }
    }

    func clear() {
        guard result != nil else { return }
        result = nil
        images.removeAll()
        code.number("")
        code.string = ""
    }

    func copyResult() {
        guard let output = result?.output, !output.isEmpty else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(output, forType: .string)
    }

    override func layout() {
        super.layout()
        code.setFrameSize(.init(width: contentSize.width, height: max(code.frame.height, contentSize.height)))
        if !images.isEmpty, !inLiveResize, imageWidth != pictureWidth { render(preservePosition: true) }
    }

    private var pictureWidth: CGFloat { max(1, contentSize.width - 90) }

    private func render(preservePosition: Bool) {
        guard let result else { return }
        let palette = theme.palette
        colors = (palette.dark, palette.highContrast)
        backgroundColor = palette.fill(.code)
        code.ink = palette.secondary
        let language = result.category == .fileEdit ? "diff" : "text"
        let body = NSMutableAttributedString(attributedString: CodeStyle.attributed(result.output,
                                                                                      language: language, theme: theme))
        code.number(body.string)
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 5
        paragraph.lineBreakMode = .byCharWrapping
        body.addAttributes([.font: theme.font(.code, size: 13), .paragraphStyle: paragraph],
                           range: NSRange(location: 0, length: body.length))
        imageWidth = pictureWidth
        for image in images where image.size.width > 0 && image.size.height > 0 {
            let ratio = min(1, min(imageWidth / image.size.width, 360 / image.size.height))
            let attachment = NSTextAttachment()
            attachment.image = image
            attachment.bounds = NSRect(origin: .zero, size: NSSize(width: image.size.width * ratio,
                                                                   height: image.size.height * ratio))
            if body.length > 0 { body.append(NSAttributedString(string: "\n\n")) }
            body.append(NSAttributedString(attachment: attachment))
        }
        let selection = code.selectedRange(), scroll = contentView.bounds.origin
        code.textStorage?.setAttributedString(body)
        if preservePosition {
            if NSMaxRange(selection) <= body.length { code.setSelectedRange(selection) }
            contentView.scroll(to: scroll)
            reflectScrolledClipView(contentView)
        } else {
            let beginning = NSRange(location: 0, length: 0)
            code.setSelectedRange(beginning)
            code.scrollRangeToVisible(beginning)
        }
        code.needsDisplay = true
    }
}

struct ToolResultPreview: NSViewRepresentable {
    let result: ToolReadingResult
    let theme: DesktopAppearance

    func makeNSView(context: Context) -> ToolResultPaper { ToolResultPaper(theme) }
    func updateNSView(_ view: ToolResultPaper, context: Context) { view.show(result) }
}
