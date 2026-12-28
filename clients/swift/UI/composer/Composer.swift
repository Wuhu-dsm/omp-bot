import AppKit

struct Drafts {
    struct Pending {
        let conversation: String
        let request = UUID().uuidString
        let text: String
    }
    private var values = [String?: String]()
    private(set) var pending = [String: Pending]()

    subscript(_ conversation: String?) -> String {
        get { values[conversation] ?? "" }
        set { values[conversation] = newValue.isEmpty ? nil : newValue }
    }

    mutating func begin(_ conversation: String?) -> Pending? {
        let text = self[conversation]
        let id = conversation ?? UUID().uuidString
        guard pending[id] == nil, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        let intent = Pending(conversation: id, text: text)
        pending[id] = intent
        self[conversation] = ""
        return intent
    }

    mutating func settle(_ intent: Pending, accepted: Bool) {
        let key = intent.conversation
        guard pending[key]?.request == intent.request else { return }
        pending[key] = nil
        if !accepted { self[key] = [intent.text, self[key]].filter { !$0.isEmpty }.joined(separator: "\n") }
    }
}

final class InputText: NSTextView {
    var onSubmit: (() -> Void)?
    var onFocus: ((Bool) -> Void)?
    private var displaced = ""

    override func becomeFirstResponder() -> Bool {
        let ok = super.becomeFirstResponder()
        if ok { onFocus?(true) }
        return ok
    }

    override func resignFirstResponder() -> Bool {
        let ok = super.resignFirstResponder()
        if ok { onFocus?(false) }
        return ok
    }

    override func keyDown(with event: NSEvent) {
        if !hasMarkedText(), [36, 76].contains(event.keyCode) {
            if event.modifierFlags.contains(.shift) {
                if isEditable { insertNewline(nil) }
            } else if event.modifierFlags.intersection([.control, .command, .option]).isEmpty {
                onSubmit?()
            } else {
                super.keyDown(with: event)
            }
            return
        }
        super.keyDown(with: event)
    }

    override func setMarkedText(_ string: Any, selectedRange: NSRange, replacementRange: NSRange) {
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
    let input = InputText()
    let send: Action
    let workspace = ActionLabel()
    let branch = ActionLabel()
    private let machine = ActionLabel()
    let model: Action
    private let permission: Action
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
    var onEdit: ((String) -> Void)?
    var onHeight: (() -> Void)?

    init(_ theme: DesktopAppearance, workspace path: URL, branch name: String) {
        self.theme = theme
        send = Action(theme, "发送", icon: "arrow.up", style: .primary)
        model = Action(theme, "当前模型", style: .line, size: 12)
        examples = Action(theme, "插入示例提问", style: .feature)
        examples.image = symbol("plus", 16)
        permission = Action(theme, "工具执行前需确认", icon: "checkmark.shield", text: "需确认", size: 12)
        envelope = Panel(theme, .tray)
        card = Panel(theme)
        rim = GlassRimView(theme)
        super.init(frame: .zero)
        let menu = NSMenu()
        for text in ["检查深色模式下的文字对比度", "整理本周的项目更新", "给一张雨天的街巷照片取名"] {
            menu.addItem(withTitle: text, action: #selector(insertExample(_:)), keyEquivalent: "").target = self
        }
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
            self?.rim.focused = value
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
        install(envelope, machine, workspace, branch, card)
        card.install(prompt, scroll, examples, model, permission, send, rim)
        model.isEnabled = false
        permission.isEnabled = false
        apply()
    }

    required init?(coder: NSCoder) { nil }

    @objc private func insertExample(_ item: NSMenuItem) {
        guard examples.isEnabled, input.isEditable, !input.hasMarkedText() else { return }
        window?.makeFirstResponder(input)
        input.insertText(item.title, replacementRange: input.selectedRange())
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
        send.radius = scenic ? 16.5 : 16
        model.font = theme.font(scenic ? 12 : 13, weight: .medium)
        model.image = symbol("shippingbox", 12)?.tinted(p.accent)
        model.radius = scenic ? 15 : 14
        permission.font = theme.font(13)
        input.textColor = p.ink
        input.insertionPointColor = p.accent
        input.selectedTextAttributes = [.backgroundColor: p.accent.withAlphaComponent(0.28)]
        for pill in [machine, workspace, branch] { pill.apply(theme) }
        for button in [send, model, permission, examples] { button.needsDisplay = true }
        updateButton()
        needsLayout = true
    }

    func update(welcome: Bool, editable: Bool, ready: Bool, active: Bool, stopping: Bool,
                chatOnly: Bool, model: String?, placeholder: String) {
        self.welcome = welcome
        self.ready = ready
        examples.isEnabled = editable && !covered
        self.stopping = stopping
        if self.chatOnly != chatOnly {
            self.chatOnly = chatOnly
            permission.identify(chatOnly ? "纯对话，工具已关闭" : "工具执行前需确认")
            permission.image = symbol(chatOnly ? "bubble.left" : "checkmark.shield", 13)
        }
        prompt.stringValue = placeholder
        if self.editable != editable || input.isEditable != (editable && !covered) || interruptible != active {
            self.editable = editable
            input.isEditable = editable && !covered
            interruptible = active
            send.image = symbol(active ? "stop.fill" : editable ? "arrow.up" : "lock", active ? 12 : 15)
        }
        send.identify(stopping ? "正在中断" : active ? "中断" : editable ? "发送" : "只读")
        self.model.title = model ?? "未配置模型"
        envelope.isHidden = !welcome
        for item in [machine, workspace, branch] { item.isHidden = !welcome }
        updateButton()
        needsLayout = true
    }

    func replace(_ text: String) {
        input.endComposition()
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
        if !input.hasMarkedText() { onEdit?(input.string) }
        updateButton()
        needsLayout = true
    }

    private func submit() {
        guard !interruptible, !stopping, send.isEnabled, !input.hasMarkedText() else { return }
        onSubmit?(input.string)
    }

    private func updateButton() {
        let nonempty = !input.string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        send.isEnabled = !covered && !stopping && (interruptible || (ready && input.isEditable && !input.hasMarkedText() && nonempty))
    }

    override func layout() {
        super.layout()
        let w = bounds.width
        let scenic = theme.hasScenery
        let edge: CGFloat = welcome ? (scenic ? 3 : 5) : 0
        let header = welcome ? welcomeInset - edge : 0
        let controls: CGFloat = scenic ? 65 : 59
        let fixed = header + edge + controls
        envelope.frame = bounds
        let row: CGFloat = scenic ? 4 : 6
        machine.place(20, row, 58, 28)
        let room = max(0, w - 116)
        let project = min(room * 0.58, max(64, workspace.idealWidth))
        workspace.place(86, row, project, 28)
        branch.place(98 + project, row, room - project, 28)
        card.place(edge, header, w - 2 * edge, bounds.height - header - edge)
        let width = card.bounds.width, h = card.bounds.height
        rim.frame = card.bounds
        prompt.place(16, 14, width - 34, scenic ? 23 : 22)
        scroll.place(18, 14, width - 36, h - controls)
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
        let side: CGFloat = scenic ? 33 : 32
        let trailing: CGFloat = scenic ? 12 : 10
        send.place(width - trailing - side, h - 42, side, side)
        let compact = width < 390
        let label: CGFloat = compact ? 32 : 84
        let permissionX = send.frame.minX - 8 - label
        let hint = compact ? "" : chatOnly ? "纯对话" : "需确认"
        if permission.title != hint { permission.title = hint }
        permission.place(permissionX, send.frame.midY - 15, label, 30)
        let size: CGFloat = scenic ? 30 : 28
        examples.place(11, send.frame.midY - 15, 30, 30)
        model.place(47, send.frame.midY - size / 2, min(scenic ? 150 : 182, permissionX - 54), size)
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
        glyph.contentTintColor = theme.palette.secondary
    }

    override func layout() {
        super.layout()
        glyph.place(0, 6, 16, 16)
        label.place(22, 5, bounds.width - 22, 19)
    }
}
