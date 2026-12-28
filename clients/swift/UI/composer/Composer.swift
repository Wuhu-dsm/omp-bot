import SwiftUI
import OmpClient

struct Drafts {
    struct Pending {
        let conversation: String
        let request = UUID().uuidString
        let text: String
        let original: String
        let items: [DraftAttachment]
        var images: [SelectedImage] { items.compactMap(\.image) }
        var imageNames: [String] { items.filter { $0.image != nil }.map(\.name) }
    }
    private var values = [String?: String]()
    private(set) var pending = [String: Pending]()

    subscript(_ conversation: String?) -> String {
        get { values[conversation] ?? "" }
        set { values[conversation] = newValue.isEmpty ? nil : newValue }
    }

    mutating func begin(_ conversation: String?, content: String? = nil, items: [DraftAttachment] = []) -> Pending? {
        let text = content ?? self[conversation]
        let id = conversation ?? UUID().uuidString
        guard pending[id] == nil, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        let intent = Pending(conversation: id, text: text, original: self[conversation], items: items)
        pending[id] = intent
        self[conversation] = ""
        return intent
    }

    mutating func settle(_ intent: Pending, accepted: Bool) {
        let key = intent.conversation
        guard pending[key]?.request == intent.request else { return }
        pending[key] = nil
        if !accepted { self[key] = [intent.original, self[key]].filter { !$0.isEmpty }.joined(separator: "\n") }
    }
}

final class InputText: NSTextView {
    var receivePaste: ((NSPasteboard, Bool) -> Bool)?

    override func paste(_ sender: Any?) {
        if receivePaste == nil { super.paste(sender) }
        else { _ = receivePaste?(.general, false) }
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        if receivePaste != nil && sender.draggingPasteboard.availableType(from: [.fileURL, .png, .tiff]) != nil {
            return isEditable ? .copy : []
        }
        return super.draggingEntered(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if let receivePaste { return receivePaste(sender.draggingPasteboard, false) }
        return super.performDragOperation(sender)
    }

    var onSubmit: (() -> Void)?
    let recall = Recall()
    var onRecall: (() -> Void)?
    var onFocus: ((Bool) -> Void)?
    private var displaced = ""
    var animateCaret = false { didSet { if !animateCaret { stopCaret() } } }

    private var caret: NSView? {
        if #available(macOS 14.0, *) { return subviews.first { $0 is NSTextInsertionIndicator } }
        return nil
    }

    private func stopCaret() {
        caret?.layer?.removeAnimation(forKey: "catboy.caret")
    }

    // Only move AppKit's indicator. Text, selection, blink and IME geometry stay native.
    private func edit(_ change: () -> Void) {
        guard animateCaret, window?.isKeyWindow == true, window?.firstResponder === self, !hasMarkedText(),
              selectedRanges.count == 1, selectedRange().length == 0,
              let point = caret, let layer = point.layer else { change(); return }
        let before = point.frame.origin
        var x = before.x
        if let move = layer.animation(forKey: "catboy.caret") as? CABasicAnimation {
            if let live = layer.presentation() { x = live.frame.minX }
            else { x += (move.fromValue as? NSNumber)?.doubleValue ?? 0 }
            stopCaret()
        }
        change()
        guard point === caret, before.y == point.frame.minY, before.x != point.frame.minX, !hasMarkedText(),
              abs(before.x - point.frame.minX) < 28, abs(x - point.frame.minX) > 0.25 else { return }
        let motion = CABasicAnimation(keyPath: "transform.translation.x")
        motion.fromValue = x - point.frame.minX
        motion.toValue = 0
        motion.duration = 0.08
        motion.timingFunction = CAMediaTimingFunction(name: .easeOut)
        layer.add(motion, forKey: "catboy.caret")
    }

    override func insertText(_ string: Any, replacementRange: NSRange) {
        let text = (string as? String) ?? (string as? NSAttributedString)?.string
        if let text, !hasMarkedText(), recall.jump(self, to: text) { return }
        guard replacementRange.length == 0, text?.prefix(2).count == 1 else {
            stopCaret()
            super.insertText(string, replacementRange: replacementRange)
            return
        }
        edit { super.insertText(string, replacementRange: replacementRange) }
    }

    override func deleteBackward(_ sender: Any?) {
        edit { super.deleteBackward(sender) }
    }

    override func setSelectedRanges(_ ranges: [NSValue], affinity: NSSelectionAffinity, stillSelecting flag: Bool) {
        stopCaret()
        super.setSelectedRanges(ranges, affinity: affinity, stillSelecting: flag)
    }

    override func becomeFirstResponder() -> Bool {
        let ok = super.becomeFirstResponder()
        if ok { onFocus?(true) }
        return ok
    }

    override func resignFirstResponder() -> Bool {
        stopCaret()
        let ok = super.resignFirstResponder()
        if ok { onFocus?(false) }
        return ok
    }

    override func keyDown(with event: NSEvent) {
        if event.keyCode == 9, !hasMarkedText(), let receivePaste,
           !event.modifierFlags.intersection([.control, .command]).isEmpty {
            _ = receivePaste(.general, event.modifierFlags.contains(.shift))
            return
        }
        if !hasMarkedText(), [36, 76].contains(event.keyCode) {
            if event.modifierFlags.contains(.shift) {
                if isEditable { insertNewline(nil) }
            } else if event.modifierFlags.intersection([.control, .command, .option]).isEmpty {
                if !event.isARepeat { onSubmit?() }
            } else {
                super.keyDown(with: event)
            }
            return
        }
        super.keyDown(with: event)
    }

    override func setMarkedText(_ string: Any, selectedRange: NSRange, replacementRange: NSRange) {
        stopCaret()
        if !hasMarkedText() {
            let range = replacementRange.location == NSNotFound ? self.selectedRange() : replacementRange
            displaced = Range(range, in: self.string).map { String(self.string[$0]) } ?? ""
        }
        super.setMarkedText(string, selectedRange: selectedRange, replacementRange: replacementRange)
    }

    override func unmarkText() {
        super.unmarkText()
        displaced = ""
    }

    func endComposition() {
        if hasMarkedText() {
            let range = markedRange(), original = displaced
            inputContext?.discardMarkedText()
            if range.location != NSNotFound && NSMaxRange(range) <= (string as NSString).length {
                insertText(original, replacementRange: range)
            }
            unmarkText()
        }
    }
}

final class Composer: Plane, NSTextViewDelegate, @MainActor NSTextStorageDelegate {
    let attachments = AttachmentShelf()
    var inputVersion = 0
    var pendingRead: Task<Void, Never>?
    var secretAliases = Set<String>()
    var secretNames: [String] { secretAliases.sorted() }
    private lazy var strip = NSHostingView(rootView: AttachmentStrip(shelf: attachments, motion: theme.animatesControls))

    func attachmentsChanged() {
        sent = false
        updateButton()
        needsLayout = true
    }

    let usage = UsageState()
    let input = InputText()
    var recall: Recall { input.recall }
    private var sent = false
    let send: Action
    let workspace = ActionLabel()
    let branch = ActionLabel()
    private let machine = ActionLabel()
    private var model = "未配置模型"
    private var modelOverride: String?
    var completionChanged, onReplace, onModel, onSelection: (() -> Void)?
    var completionSecretNames: () -> [String] = { [] }
    var suggesting = false { didSet { prompt.isHidden = suggesting || !input.string.isEmpty } }

    func showModel(_ label: String?) {
        guard modelOverride != label else { return }
        modelOverride = label
        bar.rootView = controls()
    }

    func textViewDidChangeSelection(_ notification: Notification) { onSelection?() }
    private(set) lazy var bar = NSHostingView(rootView: controls())
    private let examples: Action
    private let prompt = caption()
    private let scroll = NSScrollView()
    private let envelope: Panel
    private let card: Panel
    private let rim: GlassRimView
    private let theme: DesktopAppearance
    private var ready = false
    private var editable = false
    var covered = false {
        didSet {
            guard covered != oldValue else { return }
            input.isEditable = editable && !covered
            examples.isEnabled = editable && !covered
            updateButton()
        }
    }
    private var stopping = false
    private(set) var interruptible = false
    private var welcome = true
    private var chatOnly = false
    var welcomeInset: CGFloat { theme.hasScenery ? 41 : 47 }
    private(set) var preferredHeight: CGFloat = 133
    var limit: CGFloat = 220 { didSet { if oldValue != limit { needsLayout = true } } }
    var onSubmit: ((String) -> Void)?
    var onCancel: (() -> Void)?
    var onSteer: (() -> Void)?
    var onEdit: ((String) -> Void)?
    var onHeight: (() -> Void)?

    init(_ theme: DesktopAppearance, workspace path: URL, branch name: String) {
        self.theme = theme
        send = Action(theme, "发送", icon: "arrow.up", style: .primary)
        examples = Action(theme, "插入示例提问", style: .feature)
        examples.image = symbol("plus", 16)
        envelope = Panel(theme, .tray)
        card = Panel(theme)
        rim = GlassRimView(theme)
        super.init(frame: .zero)
        let menu = NSMenu()
        for text in ["检查深色模式下的文字对比度", "整理本周的项目更新", "给一张雨天的街巷照片取名"] {
            menu.addItem(withTitle: text, action: #selector(insertExample(_:)), keyEquivalent: "").target = self
        }
        menu.addItem(.separator())
        menu.addItem(withTitle: "添加图片或文本文件…", action: #selector(chooseAttachments), keyEquivalent: "").target = self
        menu.addItem(withTitle: "麦克风暂不可用", action: nil, keyEquivalent: "").isEnabled = false
        examples.menu = menu
        examples.perform = { [weak self] in
            guard let self, !input.hasMarkedText() else { return }
            examples.menu?.popUp(positioning: nil, at: .init(x: 0, y: examples.bounds.height + 4), in: examples)
        }
        machine.set("本机", symbol: "desktopcomputer")
        workspace.set(path.lastPathComponent, symbol: "folder")
        workspace.toolTip = path.path
        branch.set(name, symbol: "point.3.connected.trianglepath.dotted")
        input.isRichText = false
        input.isAutomaticQuoteSubstitutionEnabled = false
        input.isAutomaticDashSubstitutionEnabled = false
        input.isAutomaticTextReplacementEnabled = false
        input.isAutomaticSpellingCorrectionEnabled = false
        input.allowsUndo = true
        input.drawsBackground = false
        input.textContainerInset = .zero
        input.textContainer?.lineFragmentPadding = 0
        input.isHorizontallyResizable = false
        input.isVerticallyResizable = true
        input.autoresizingMask = [.width]
        input.textContainer?.widthTracksTextView = true
        input.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        input.setAccessibilityLabel("输入消息")
        input.delegate = self
        input.textStorage?.delegate = self
        input.onFocus = { [weak self] value in
            self?.card.focused = value
            self?.envelope.focused = value
            self?.rim.focused = value
        }
        input.onRecall = { [weak self] in
            self?.sent = false
            self?.updateButton()
            self?.needsLayout = true
        }
        input.onSubmit = { [weak self] in self?.submit() }
        send.perform = { [weak self] in
            guard let self, send.isEnabled else { return }
            if interruptible { onCancel?() } else { submit() }
        }
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay
        scroll.documentView = input
        install(envelope, machine, workspace, branch, card, rim)
        bar.matchContainer()
        strip.matchContainer()
        card.install(prompt, scroll, bar, strip)
        startAttachments()
        apply()
    }

    required init?(coder: NSCoder) { nil }

    @objc private func insertExample(_ item: NSMenuItem) {
        guard examples.isEnabled, input.isEditable, !input.hasMarkedText() else { return }
        window?.makeFirstResponder(input)
        input.insertText(item.title, replacementRange: input.selectedRange())
    }

    private func controls() -> ComposerBar {
        ComposerBar(usage: usage, examples: examples, send: send, model: modelOverride ?? model, chatOnly: chatOnly,
                    choose: { [weak self] in self?.onModel?() }, motion: theme.animatesControls,
                    active: interruptible, enqueue: { [weak self] in self?.submit() },
                    steer: { [weak self] in self?.onSteer?() },
                    palette: theme.palette, dark: theme.isDark)
    }

    func apply() {
        let p = theme.palette
        envelope.apply()
        card.apply()
        let scenic = theme.hasScenery
        prompt.font = theme.font(scenic ? 15 : 14)
        prompt.textColor = p.muted.withAlphaComponent(scenic ? 1 : 0.9)
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = scenic ? 23 : 22
        style.maximumLineHeight = style.minimumLineHeight
        input.defaultParagraphStyle = style
        input.typingAttributes[.paragraphStyle] = style
        if let storage = input.textStorage {
            storage.addAttribute(.paragraphStyle, value: style, range: NSRange(location: 0, length: storage.length))
        }
        input.font = prompt.font
        send.radius = 16
        examples.radius = 15
        bar.rootView = controls()
        input.textColor = p.ink
        input.insertionPointColor = p.accent
        input.animateCaret = theme.animatesControls
        input.selectedTextAttributes = [.backgroundColor: p.accent.withAlphaComponent(0.28)]
        for pill in [machine, workspace, branch] { pill.apply(theme) }
        for button in [send, examples] { button.needsDisplay = true }
        updateButton()
        needsLayout = true
    }

    func update(welcome: Bool, editable: Bool, ready: Bool, active: Bool, stopping: Bool,
                chatOnly: Bool, model: String?, placeholder: String) {
        self.welcome = welcome
        self.ready = ready
        examples.isEnabled = editable && !covered
        self.stopping = stopping
        let caption = model ?? "未配置模型"
        if self.chatOnly != chatOnly || self.model != caption {
            self.chatOnly = chatOnly
            self.model = caption
            bar.rootView = controls()
        }
        prompt.stringValue = placeholder
        if self.editable != editable || input.isEditable != (editable && !covered) || interruptible != active {
            self.editable = editable
            input.isEditable = editable && !covered
            interruptible = active
            bar.rootView = controls()
            send.image = symbol(active ? "stop.fill" : editable ? "arrow.up" : "lock", active ? 12 : 15)
        }
        send.identify(stopping ? "正在中断" : active ? "中断" : editable ? "发送" : "只读")
        envelope.isHidden = !welcome
        card.embedded = welcome
        rim.outer = welcome
        for item in [machine, workspace, branch] { item.isHidden = !welcome }
        updateButton()
        needsLayout = true
    }

    func replace(_ text: String) {
        inputVersion &+= 1
        input.endComposition()
        onReplace?()
        showModel(nil)
        recall.reset()
        sent = false
        input.string = text
        input.undoManager?.removeAllActions(withTarget: input)
        input.setSelectedRange(NSRange(location: (text as NSString).length, length: 0))
        updateButton()
        needsLayout = true
    }

    func textStorage(_ storage: NSTextStorage, didProcessEditing edits: NSTextStorageEditActions,
                     range: NSRange, changeInLength: Int) {
        if edits.contains(.editedCharacters) { prompt.isHidden = storage.length > 0 }
    }

    func textDidChange(_ notification: Notification) {
        inputVersion &+= 1
        if !input.hasMarkedText() && attachments.items.contains(where: { $0.text != nil && !input.string.contains($0.token) }) {
            attachments.items.removeAll { $0.text != nil && !input.string.contains($0.token) }
        }
        recall.edited()
        sent = false
        if !input.hasMarkedText() { onEdit?(input.string) }
        completionChanged?()
        updateButton()
        needsLayout = true
    }

    private func submit() {
        guard !stopping, send.isEnabled, !input.hasMarkedText(), input.isEditable else { return }
        if interruptible { onSubmit?(input.string); return }
        guard !sent else { return }
        sent = true
        onSubmit?(input.string)
    }

    private func updateButton() {
        let nonempty = !attachments.images.isEmpty || !input.string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        send.isEnabled = !covered && !stopping && (interruptible || (ready && !attachments.blocked && input.isEditable && !input.hasMarkedText() && nonempty))
    }

    override func layout() {
        super.layout()
        let w = bounds.width
        let scenic = theme.hasScenery
        let edge: CGFloat = welcome ? (scenic ? 3 : 5) : 0
        let header = welcome ? welcomeInset - edge : 0
        let controls: CGFloat = scenic ? 65 : 59
        let shelf = attachments.height
        let fixed = header + edge + controls + shelf
        envelope.frame = bounds
        let row: CGFloat = scenic ? 4 : 6
        machine.place(20, row, 58, 28)
        let room = max(0, w - 116)
        let project = min(room * 0.58, max(64, workspace.idealWidth))
        workspace.place(86, row, project, 28)
        branch.place(98 + project, row, room - project, 28)
        card.place(edge, header, w - 2 * edge, bounds.height - header - edge)
        let width = card.bounds.width, h = card.bounds.height
        rim.frame = bounds
        strip.isHidden = shelf == 0
        strip.place(14, 9, width - 28, shelf)
        prompt.place(16, 14 + shelf, width - 34, scenic ? 23 : 22)
        scroll.place(18, 14 + shelf, width - 36, h - controls - shelf)
        input.setFrameSize(NSSize(width: scroll.contentSize.width, height: max(22, input.frame.height)))
        if let layout = input.layoutManager, let container = input.textContainer {
            layout.ensureLayout(for: container)
            let lines = ceil(max(layout.usedRect(for: container).maxY, layout.extraLineFragmentRect.maxY))
            let viewport = window?.contentView?.bounds.height ?? .greatestFiniteMagnitude
            let cap = min(256, floor(viewport * 0.26), limit - fixed)
            let height = max(27, min(cap, lines + 4))
            if preferredHeight != fixed + height {
                preferredHeight = fixed + height
                onHeight?()
            }
        }
        bar.place(0, h - (scenic ? 43 : 39), width, 34)
    }
}

final class ActionLabel: Plane {
    private let glyph = NSImageView()
    private let label = caption()
    var value: String {
        get { label.stringValue }
        set { label.stringValue = newValue }
    }
    var idealWidth: CGFloat { ceil(label.intrinsicContentSize.width) + 30 }

    func set(_ title: String, symbol name: String) {
        glyph.image = symbol(name, 12)
        label.stringValue = title
        install(glyph, label)
    }

    func apply(_ theme: DesktopAppearance) {
        label.font = theme.font(theme.hasScenery ? 13 : 14)
        label.textColor = theme.palette.secondary
        glyph.contentTintColor = theme.palette.accent.blended(withFraction: 0.42, of: theme.palette.secondary)
    }

    override func layout() {
        super.layout()
        glyph.place(0, 6, 16, 16)
        label.place(22, 5, bounds.width - 22, 19)
    }
}
