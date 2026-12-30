import SwiftUI
import OmpClient

struct Drafts {
    struct Pending {
        let conversation: String
        let request = UUID().uuidString
        let text: String
        let original: String
        let items: [DraftAttachment]
        var chips: [PromptChip] = []
        var oneTurn: ModelSelection?
        var images: [SelectedImage] { items.orderedImages.compactMap(\.image) }
        var imageNames: [String] { items.orderedImages.map(\.name) }

        func restoring(_ later: [DraftAttachment]) -> [DraftAttachment] {
            // The rejected draft may itself contain a literal copy of a later marker.
            guard !original.isEmpty else { return items + later }
            let prefix = original + "\n"
            return items + later.map { item in
                guard !item.token.isEmpty else { return item }
                var shifted = item
                shifted.location += prefix.utf16.count
                shifted.priorCopies += prefix.ranges(of: item.token).count
                return shifted
            }
        }
    }
    private var values = [String?: String]()
    private(set) var pending = [String: Pending]()

    subscript(_ conversation: String?) -> String {
        get { values[conversation] ?? "" }
        set { values[conversation] = newValue.isEmpty ? nil : newValue }
    }

    mutating func begin(_ conversation: String?, content: String? = nil, items: [DraftAttachment] = [],
                        chips: [PromptChip] = [], oneTurn: ModelSelection? = nil) -> Pending? {
        let text = content ?? self[conversation]
        let id = conversation ?? UUID().uuidString
        guard pending[id] == nil, items.contains(where: { $0.image != nil }) || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        let intent = Pending(conversation: id, text: text, original: self[conversation], items: items, chips: chips, oneTurn: oneTurn)
        pending[id] = intent
        self[conversation] = ""
        return intent
    }

    @discardableResult
    mutating func settle(_ intent: Pending, accepted: Bool) -> Bool {
        let key = intent.conversation
        guard pending[key]?.request == intent.request else { return false }
        pending[key] = nil
        if !accepted { self[key] = [intent.original, self[key]].filter { !$0.isEmpty }.joined(separator: "\n") }
        return true
    }
}

final class Composer: Plane, NSTextViewDelegate, @MainActor NSTextStorageDelegate {
    let attachments = AttachmentShelf()
    var inputVersion = 0
    var insertingCompletion = false
    var pendingRead: Task<Void, Never>?
    var readAnchor: FileAnchor?
    var pendingAlias: Task<Void, Never>?
    var resolveAlias: ((String) async throws -> MentionPage)?
    var aliasError: ((String) -> Void)?
    var secretAliases = Set<String>()
    var secretNames: [String] { secretAliases.sorted() }
    private lazy var strip = NSHostingView(rootView: attachmentStrip())

    func attachmentsChanged() {
        sent = false
        updateButton()
        needsLayout = true
        input.needsDisplay = true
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
    var completionChanged, onReplace, onSelection: (() -> Void)?
    var onRevokeTools: ((Int) -> Void)?
    private(set) var revokeGeneration = 0
    var revokeOwner: String? {
        didSet {
            guard oldValue != revokeOwner else { return }
            revokeGeneration &+= 1
            bar.rootView = controls()
        }
    }
    var onPreset: (() -> Void)?
    var badge = ModelBadge() {
        didSet { if oldValue != badge { bar.rootView = controls() } }
    }
    var onModel: (() -> Void)? { didSet { bar.rootView = controls() } }
    var submitCompletion: (() -> Bool)?
    var protectPaste: ((Composer, String, String, PasteLocation) async -> Void)?
    var suggesting = false { didSet { prompt.isHidden = suggesting || !input.string.isEmpty } }

    func showModel(_ label: String?) {
        guard modelOverride != label else { return }
        modelOverride = label
        bar.rootView = controls()
    }

    func textViewDidChangeSelection(_ notification: Notification) {
        pendingAlias?.cancel()
        onSelection?()
    }
    private(set) lazy var bar = NSHostingView(rootView: controls())
    private let examples: Action
    private let prompt = caption()
    private let scroll = NSScrollView()
    // One live backing from first display through recent-session restoration.
    private let surface: Panel
    private let content = Plane()
    func useParentSurface() { surface.embedded = true }
    private let rim: GlassRimView

    func alignLight(in scenery: SceneryView, rail: CGFloat) {
        let box = scenery.convert(bounds, from: self)
        scenery.surfaces = .init(editor: box, radius: welcome ? GlassMetrics.trayRadius : GlassMetrics.editorRadius,
                                 rail: rail)
        rim.align(in: box, crop: scenery.crop)
    }

    let theme: DesktopAppearance
    var modelReady = true {
        didSet {
            guard modelReady != oldValue else { return }
            sent = false
            updateButton()
            bar.rootView = controls()
        }
    }
    private var ready = false
    private var editable = false
    var covered = false {
        didSet {
            guard covered != oldValue else { return }
            input.isEditable = editable && !covered
            examples.isEnabled = editable && !covered
            bar.rootView = controls()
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
    var automatic = false {
        didSet {
            if oldValue == automatic { return }
            input.toolTip = automatic ? "生成中回车侧问，连按两次回车或 ⌥ 回车插话。侧问抽屉可收起或返回。" : nil
            bar.rootView = controls()
        }
    }
    var onFollowUp: (() -> Void)?
    var onSteer: (() -> Void)? { didSet { bar.rootView = controls() } }
    var onEdit: ((String) -> Void)?
    var onHeight: (() -> Void)?

    init(_ theme: DesktopAppearance, workspace path: URL, branch name: String) {
        self.theme = theme
        send = Action(theme, "发送", icon: "arrow.up", style: .send)
        examples = Action(theme, "添加附件或插入示例提问", style: .feature)
        examples.image = symbol("plus", 16)
        surface = Panel(theme, .tray)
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
        input.textContainerInset = NSSize(width: 0, height: 2)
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
            if !value { self?.pendingAlias?.cancel() }
            self?.surface.focused = value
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
        install(surface, machine, workspace, branch, content, rim)
        bar.matchContainer()
        strip.matchContainer()
        content.install(prompt, scroll, bar, strip)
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
        let revoke: (() -> Void)? = revokeOwner == nil ? nil : { [weak self, revokeGeneration] in
            self?.onRevokeTools?(revokeGeneration)
        }
        return ComposerBar(usage: usage.onContext == nil || !theme.options.controls.showContext ? nil : usage, examples: examples, send: send,
                    model: modelOverride ?? model, chatOnly: chatOnly, project: attachments.project, choose: input.isEditable ? onModel : nil,
                    canChoose: (modelReady || badge.selectable) && editable && !covered && !interruptible && ready, motion: theme.animatesControls,
                    enqueue: { [weak self] in self?.onFollowUp?() }, steer: interruptible ? onSteer : nil,
                    palette: theme.palette, dark: theme.isDark, glass: theme.usesGlass, revoke: revoke, automatic: automatic,
                    badge: badge, look: theme, pickPreset: badge.preset == nil ? nil : onPreset,
                    canPickPreset: editable && !covered && !interruptible && ready)
    }

    private func attachmentStrip() -> AttachmentStrip {
        AttachmentStrip(shelf: attachments, motion: theme.animatesControls, palette: theme.palette, dark: theme.isDark, glass: theme.usesGlass)
    }

    func apply() {
        let p = theme.palette
        strip.rootView = attachmentStrip()
        surface.apply()
        let scenic = theme.hasScenery
        input.controls = theme.savedOptions.controls
        prompt.font = theme.composerFont
        prompt.textColor = p.muted.withAlphaComponent(scenic ? 1 : 0.9)
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = max(theme.composerRole.lineHeight, theme.composerFont.pointSize + 7)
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
        for pill in [machine, workspace, branch] { pill.apply(theme, role: .bodyStrong) }
        for button in [send, examples] { button.needsDisplay = true }
        updateButton()
        needsLayout = true
    }

    func update(welcome: Bool, editable: Bool, ready: Bool, active: Bool, stopping: Bool,
                chatOnly: Bool, model: String?, placeholder: String) {
        self.welcome = welcome
        let readinessChanged = self.ready != ready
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
        if readinessChanged || self.editable != editable || input.isEditable != (editable && !covered) || interruptible != active {
            self.editable = editable
            input.isEditable = editable && !covered
            interruptible = active
            bar.rootView = controls()
            send.image = symbol(active ? "stop.fill" : editable ? "arrow.up" : "lock", active ? 12 : 15)
        }
        send.identify(stopping ? "正在中断" : active ? "中断" : editable ? "发送" : "只读")
        surface.setWelcome(welcome)
        rim.outer = welcome
        for item in [machine, workspace, branch] { item.isHidden = !welcome }
        updateButton()
        needsLayout = true
    }

    func replace(_ text: String, sideCommand: Bool = false) {
        pendingAlias?.cancel()
        inputVersion &+= 1
        input.endComposition()
        showModel(nil)
        onReplace?()
        recall.reset()
        sent = false
        input.string = text
        PromptChips.setCommand(sideCommand, in: input)
        attachments.restore(in: text)
        input.undoManager?.removeAllActions(withTarget: input)
        input.setSelectedRange(NSRange(location: (text as NSString).length, length: 0))
        updateButton()
        needsLayout = true
    }

    // Register before AppKit changes the text. Undo then restores the original range first,
    // so identical references (and identical literal text) cannot claim one another's metadata.
    func textView(_ textView: NSTextView, shouldChangeTextIn affected: NSRange, replacementString: String?) -> Bool {
        if replacementString != nil, let undo = input.undoManager, undo.isUndoRegistrationEnabled,
           let removal = attachments.rememberDeletion(affected, in: input.string) {
            undo.registerUndo(withTarget: input) { target in
                target.recall.shelf?.restoreDeletion(removal, in: target.string)
            }
        }
        return true
    }

    // TextKit may extend didProcessEditing over neighboring glyphs while fixing attributes.
    // Capture the actual UTF-16 replacement before those layout-only changes.
    func textStorage(_ storage: NSTextStorage, willProcessEditing edits: NSTextStorageEditActions,
                     range: NSRange, changeInLength: Int) {
        guard edits.contains(.editedCharacters) else { return }
        prompt.isHidden = storage.length > 0
        attachments.pendingEdit = (range, changeInLength)
    }

    func textDidChange(_ notification: Notification) {
        inputVersion &+= 1
        attachments.edited(input.string)
        recall.edited()
        sent = false
        if !input.hasMarkedText() { onEdit?(input.string) }
        completionChanged?()
        updateButton()
        needsLayout = true
    }

    func submit() {
        guard !stopping, send.isEnabled, !input.hasMarkedText(), input.isEditable else { return }
        if submitCompletion?() == true { return }
        if interruptible { onSubmit?(input.string); return }
        guard !sent else { return }
        sent = true
        onSubmit?(input.string)
    }

    private func updateButton() {
        let nonempty = !attachments.images.isEmpty || !input.string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        send.isEnabled = !covered && !stopping && (interruptible || (ready && modelReady && !attachments.blocked && input.isEditable && !input.hasMarkedText() && nonempty))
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
        surface.frame = bounds
        let row: CGFloat = scenic ? 4 : 6
        machine.place(20, row, 58, 28)
        let room = max(0, w - 116)
        let project = min(room * 0.58, max(64, workspace.idealWidth))
        workspace.place(86, row, project, 28)
        branch.place(98 + project, row, room - project, 28)
        content.place(edge, header, w - 2 * edge, bounds.height - header - edge)
        let width = content.bounds.width, h = content.bounds.height
        rim.frame = bounds
        strip.isHidden = shelf == 0
        strip.place(14, 9, width - 28, shelf)
        let barTop = h - (scenic ? 43 : 39)
        let textHeight = h - controls - shelf
        scroll.place(18, shelf + (barTop - shelf - textHeight) / 2, width - 36, textHeight)
        prompt.placeLine(x: 16, centerY: scroll.frame.midY, width: width - 34)
        input.setFrameSize(NSSize(width: scroll.contentSize.width, height: max(22, input.frame.height)))
        if let layout = input.layoutManager, let container = input.textContainer {
            input.badges.update(in: input, ranges: input.chipRanges().sorted { $0.location < $1.location },
                                theme: theme, layout: layout)
            layout.ensureLayout(for: container)
            input.badges.position(in: input, layout: layout, container: container)
            let lines = ceil(max(layout.usedRect(for: container).maxY, layout.extraLineFragmentRect.maxY))
            let viewport = window?.contentView?.bounds.height ?? .greatestFiniteMagnitude
            let cap = min(256, floor(viewport * 0.26), limit - fixed)
            let height = max(27, min(cap, lines + 4))
            if preferredHeight != fixed + height {
                preferredHeight = fixed + height
                onHeight?()
            }
        }
        bar.place(0, barTop, width, 34)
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

    func apply(_ theme: DesktopAppearance, role: GlassTextRole = .label, attention: Bool = false) {
        label.font = theme.font(role)
        label.textColor = attention || NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
            ? theme.palette.ink : theme.palette.secondary
        glyph.contentTintColor = role == .caption && !attention ? label.textColor : theme.palette.accent
    }

    override func layout() {
        super.layout()
        glyph.place(0, 6, 16, 16)
        label.placeLine(x: 22, centerY: bounds.midY, width: bounds.width - 22)
    }
}
