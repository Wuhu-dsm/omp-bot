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

final class Composer: Plane, NSTextViewDelegate {
    let input = InputText()
    let send: Action
    let workspace = ActionLabel()
    let branch = ActionLabel()
    private let machine = ActionLabel()
    let model: Action
    private let permission: Action
    private let prompt = caption()
    private let scroll = NSScrollView()
    private let envelope: Panel
    private let card: Panel
    private let rim: GlassRimView
    private let theme: DesktopAppearance
    private var ready = false
    private var stopping = false
    private(set) var interruptible = false
    private var welcome = true
    private(set) var preferredHeight: CGFloat = 122
    var limit: CGFloat = 220 { didSet { if oldValue != limit { needsLayout = true } } }
    var onSubmit: ((String) -> Void)?
    var onCancel: (() -> Void)?
    var onEdit: ((String) -> Void)?
    var onHeight: (() -> Void)?

    init(_ theme: DesktopAppearance, workspace path: URL, branch name: String) {
        self.theme = theme
        send = Action(theme, "发送", icon: "arrow.up", style: .primary)
        send.radius = 16
        model = Action(theme, "当前模型", icon: "shippingbox", style: .line, size: 12)
        model.radius = 14
        permission = Action(theme, "工具执行前需确认", icon: "checkmark.shield", text: "需确认", size: 12)
        envelope = Panel(theme, radius: 24, sidebar: true)
        card = Panel(theme)
        rim = GlassRimView(theme)
        super.init(frame: .zero)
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
        input.onFocus = { [weak self] value in
            self?.card.focused = value
            self?.rim.focused = value
        }
        input.onSubmit = { [weak self] in self?.submit() }
        send.perform = { [weak self] in
            if self?.interruptible == true { self?.onCancel?() } else { self?.submit() }
        }
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay
        scroll.documentView = input
        install(envelope, machine, workspace, branch, card)
        card.install(prompt, scroll, model, permission, send, rim)
        model.isEnabled = false
        permission.isEnabled = false
        apply()
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        let p = theme.palette
        envelope.apply()
        envelope.layer?.cornerRadius = 24
        envelope.layer?.borderWidth = 1
        envelope.layer?.borderColor = p.border.cgColor
        card.apply()
        prompt.font = theme.font(14)
        prompt.textColor = p.muted
        input.font = theme.font(14)
        input.textColor = p.ink
        input.insertionPointColor = p.accent
        input.selectedTextAttributes = [.backgroundColor: p.accent.withAlphaComponent(0.28)]
        for pill in [machine, workspace, branch] { pill.apply(theme) }
        for button in [send, model, permission] { button.needsDisplay = true }
        updateButton()
    }

    func update(welcome: Bool, editable: Bool, ready: Bool, active: Bool, stopping: Bool,
                model: String?, placeholder: String) {
        self.welcome = welcome
        self.ready = ready
        self.stopping = stopping
        if input.isEditable != editable { input.isEditable = editable }
        prompt.stringValue = placeholder
        if interruptible != active {
            interruptible = active
            send.image = symbol(active ? "stop.fill" : "arrow.up", active ? 12 : 14)
        }
        send.identify(stopping ? "正在中断" : active ? "中断" : "发送")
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
        prompt.isHidden = !input.string.isEmpty
        let nonempty = !input.string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        send.isEnabled = !stopping && (interruptible || (ready && input.isEditable && !input.hasMarkedText() && nonempty))
    }

    override func layout() {
        super.layout()
        let w = bounds.width
        let header: CGFloat = welcome ? 38 : 0
        envelope.frame = bounds
        machine.place(16, 4, 60, 28)
        let room = max(0, w - 106)
        let project = min(room * 0.58, max(76, workspace.idealWidth))
        workspace.place(82, 4, project, 28)
        branch.place(92 + project, 4, room - project, 28)
        card.place(0, header, w, bounds.height - header)
        let h = card.bounds.height
        rim.frame = card.bounds
        prompt.place(17, 14, w - 34, 22)
        scroll.place(17, 14, w - 34, h - 58)
        input.setFrameSize(NSSize(width: scroll.contentSize.width, height: max(22, input.frame.height)))
        if let layout = input.layoutManager, let container = input.textContainer {
            layout.ensureLayout(for: container)
            let lines = ceil(max(layout.usedRect(for: container).maxY, layout.extraLineFragmentRect.maxY))
            let height = max(26, min(max(26, limit - header - 58), lines + 4))
            if preferredHeight != header + height + 58 {
                preferredHeight = header + height + 58
                onHeight?()
            }
        }
        model.place(12, h - 39, min(174, w - 179), 28)
        permission.place(w - 143, h - 40, 90, 30)
        send.place(w - 42, h - 42, 32, 32)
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
        label.font = theme.font(12)
        label.textColor = theme.palette.secondary
        glyph.contentTintColor = theme.palette.secondary
    }

    override func layout() {
        super.layout()
        glyph.place(0, 6, 16, 16)
        label.place(22, 5, bounds.width - 22, 19)
    }
}
