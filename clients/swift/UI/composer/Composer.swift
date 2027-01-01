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
    let send: SendAction
    var sendPresentation: SendPresentation { send.presentation }
    var sendVisible: Bool { sendPresentation != .hidden }
    let location: ComposerLocation
    var workspace: ActionLabel { location.project }
    var branch: ActionLabel { location.branch }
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
    let examples: AttachmentAction
    private let prompt = caption()
    private let scroll = NSScrollView()
    // One live backing from first display through recent-session restoration.
    private let surface: Panel
    private let content = Plane()
    func useParentSurface() {
        surface.embedded = true
        updateButton()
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
            if covered { popover?.close(restore: false) }
            refreshExpansion()
            bar.rootView = controls()
            updateButton()
        }
    }
    private var stopping = false
    private(set) var interruptible = false
    private var welcome = true
    nonisolated static let expandedHeight: CGFloat = 112
    nonisolated static let welcomeHeight: CGFloat = expandedHeight + 36
    nonisolated static let compactHeight: CGFloat = 58
    var welcomeInset: CGFloat { 36 }
    private(set) var preferredHeight = Composer.compactHeight + 36
    private(set) var expanded = false
    private var editing = false
    private var revealSelection = false
    private var expansion: CGFloat = 0
    private var activeWindow = true
    weak var anchor: NSView? { didSet { refreshExpansion() } }
    weak var popover: ComposerPopover?
    var startDictation = SystemDictation.start

    // The search field in a picker takes keyboard focus, but the tray
    // underneath it must stay put until the picker gives focus back.
    private func refreshExpansion() {
        let header = welcome ? welcomeInset : 0
        let fits = limit >= header + attachments.height + Self.expandedHeight
        let open = !covered && activeWindow && fits && (editing || anchor != nil)
        guard open != expanded else { return }
        expanded = open
        revealSelection = open
        bar.rootView = controls()
        needsLayout = true
    }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        if window !== newWindow { popover?.close(restore: false) }
        super.viewWillMove(toWindow: newWindow)
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        let center = NotificationCenter.default
        for name in [NSWindow.didResignKeyNotification, NSWindow.didBecomeKeyNotification] {
            center.removeObserver(self, name: name, object: nil)
            if let window { center.addObserver(self, selector: #selector(activation(_:)), name: name, object: window) }
        }
        activeWindow = true
        editing = window?.firstResponder === input
        refreshExpansion()
    }

    @objc private func activation(_ event: Notification) {
        activeWindow = event.name == NSWindow.didBecomeKeyNotification
        if !activeWindow { popover?.close(restore: false) }
        refreshExpansion()
    }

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
        location = ComposerLocation(directory: path, branch: name, look: theme)
        send = SendAction(theme, "发送", style: .send)
        examples = AttachmentAction(theme, "添加附件或插入示例提问", style: .plain)
        examples.image = NianGaoIcon.plus.image(theme, size: 18)
        surface = Panel(theme, .tray)
        super.init(frame: .zero)
        let menu = NSMenu()
        for text in ["检查深色模式下的文字对比度", "整理本周的项目更新", "给一张雨天的街巷照片取名"] {
            menu.addItem(withTitle: text, action: #selector(insertExample(_:)), keyEquivalent: "").target = self
        }
        menu.addItem(.separator())
        menu.addItem(withTitle: "添加图片或文本文件…", action: #selector(chooseAttachments), keyEquivalent: "").target = self
        examples.menu = menu
        examples.perform = { [weak self] in
            guard let self, !input.hasMarkedText() else { return }
            presentAdditions()
        }
        if #available(macOS 14, *) { clipsToBounds = false }
        input.focusRingType = .none
        scroll.focusRingType = .none
        input.isRichText = false
        input.isAutomaticQuoteSubstitutionEnabled = false
        input.isAutomaticDashSubstitutionEnabled = false
        input.isAutomaticTextReplacementEnabled = false
        input.isAutomaticSpellingCorrectionEnabled = false
        input.allowsUndo = true
        input.drawsBackground = false
        input.textContainerInset = NSSize(width: 0, height: 4)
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
            self?.editing = value
            self?.refreshExpansion()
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
        install(surface, location, content)
        bar.matchContainer()
        strip.matchContainer()
        content.install(bar, prompt, scroll, strip)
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
        let target = send.actionID
        return ComposerBar(usage: usage.onContext == nil || !theme.options.controls.showContext ? nil : usage, examples: examples, send: send,
                    model: modelOverride ?? model, project: attachments.project, choose: input.isEditable ? onModel : nil,
                    canChoose: (modelReady || badge.selectable) && editable && !covered && !interruptible && ready, motion: theme.animatesControls,
                    enqueue: { [weak self] in self?.onFollowUp?() }, steer: interruptible ? onSteer : nil,
                    palette: theme.palette, dark: theme.isDark, revoke: revoke, automatic: automatic,
                    badge: badge, look: theme, pickPreset: badge.preset == nil ? nil : onPreset,
                    canPickPreset: editable && !covered && !interruptible && ready,
                    expanded: expanded, sendVisible: sendVisible, canDictate: input.isEditable, progress: expansion,
                    onPermissions: { [weak self] in self?.presentPermissions(target: target, revoke: revoke) },
                    onSpeak: { [weak self] in self?.dictate(target: target) })
    }

    private func attachmentStrip() -> AttachmentStrip {
        AttachmentStrip(shelf: attachments, motion: theme.animatesControls, palette: theme.palette, dark: theme.isDark)
    }

    func apply() {
        let p = theme.palette
        strip.rootView = attachmentStrip()
        surface.apply()
        input.controls = theme.savedOptions.controls
        let font = theme.composerFont
        prompt.font = font
        prompt.textColor = p.muted
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = max(theme.composerRole.lineHeight, font.pointSize + 7)
        style.maximumLineHeight = style.minimumLineHeight
        // AppKit adds fixed line-height leading above the text. Share it evenly
        // so the glyphs and badge titles stay centered on the insertion caret.
        input.badges.editorBaseline = ((style.minimumLineHeight + font.ascender + font.descender) / 2).rounded()
        input.defaultParagraphStyle = style
        input.typingAttributes[.paragraphStyle] = style
        if let storage = input.textStorage {
            storage.addAttribute(.paragraphStyle, value: style, range: NSRange(location: 0, length: storage.length))
        }
        input.font = font
        examples.radius = DesktopMetrics.sendSize / 2
        bar.rootView = controls()
        input.textColor = p.ink
        input.insertionPointColor = p.ink
        input.animateCaret = theme.animatesControls
        input.selectedTextAttributes = [.backgroundColor: p.accent.withAlphaComponent(0.28)]
        location.apply(theme)
        for button in [send, examples] { button.needsDisplay = true }
        updateButton()
        needsLayout = true
    }

    func update(welcome: Bool, editable: Bool, ready: Bool, active: Bool, stopping: Bool,
                model: String?, placeholder: String, target: String? = nil) {
        let caption = model ?? "未配置模型"
        let refresh = self.ready != ready || self.editable != editable || self.model != caption ||
            input.isEditable != (editable && !covered) || interruptible != active ||
            send.actionID != target || bar.rootView.project != attachments.project
        send.actionID = target
        self.welcome = welcome
        self.ready = ready
        self.stopping = stopping
        self.editable = editable
        self.model = caption
        interruptible = active
        examples.isEnabled = editable && !covered
        prompt.stringValue = placeholder
        if refresh {
            input.isEditable = editable && !covered
            bar.rootView = controls()
        }
        location.isHidden = !welcome
        refreshExpansion()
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
        input.replaceDraft(text)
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
        let previous = sendVisible
        let valid = ready && modelReady && !attachments.blocked && input.isEditable && !input.hasMarkedText()
        send.isEnabled = !covered && !stopping && (interruptible || (valid && nonempty))
        let face: SendPresentation
        if interruptible { face = .stop }
        else if surface.embedded { face = .save }
        else if !editable { face = .locked }
        else { face = nonempty ? .send : .hidden }
        send.present(face, stopping: stopping)
        examples.hasContent = nonempty
        if previous != sendVisible { bar.rootView = controls() }
    }

    override func layout() {
        super.layout()
        let width = bounds.width
        let header = welcome ? welcomeInset : 0
        let shelf = attachments.height
        refreshExpansion()
        let target = expanded ? Self.expandedHeight : Self.compactHeight
        let fixed = header + target - 32 + shelf
        let h = max(0, bounds.height - header)
        let delta = Self.expandedHeight - Self.compactHeight
        let t = min(1, max(0, (h - shelf - Self.compactHeight) / delta))
        surface.place(0, header, width, h)
        location.position(in: width)
        content.place(0, header, width, h)
        strip.isHidden = shelf == 0
        strip.place(16, 9, width - 32, shelf)
        if expansion != t {
            expansion = t
            bar.rootView.progress = t
        }
        bar.place(0, h - 45, width, 32)
        let x = 53 - 34 * t
        let trailing: CGFloat = sendVisible ? x : 19
        let line = (input.defaultParagraphStyle?.minimumLineHeight ?? 24) + input.textContainerInset.height
        let compact = !expanded && t == 0
        // Tight windows can borrow up to 8 pt of the 18 pt gap over the tools
        // as the draft approaches its height limit. Single lines keep 32 pt.
        let cap = min(192, floor((window?.contentView?.bounds.height ?? .greatestFiniteMagnitude) * 0.24))
        let extra = max(0, h - shelf - Self.expandedHeight)
        let borrow = max(0, min(8, extra, bounds.height - limit + 8, cap - 32 - extra))
        let textHeight = compact ? min(line, 32) : 32 + extra + borrow
        if scroll.hasVerticalScroller == compact { scroll.hasVerticalScroller = !compact }
        scroll.place(x, shelf + 13 + 4 * t, width - x - trailing, textHeight)
        prompt.placeLine(x: x - 2, centerY: scroll.frame.minY + 16, width: scroll.bounds.width)
        input.setFrameSize(NSSize(width: scroll.contentSize.width, height: max(32, input.frame.height)))
        if let layout = input.layoutManager, let container = input.textContainer {
            input.badges.update(in: input, ranges: input.chipRanges().sorted { $0.location < $1.location },
                                theme: theme, layout: layout)
            layout.ensureLayout(for: container)
            input.badges.position(in: input, layout: layout, container: container)
            let lines = ceil(max(layout.usedRect(for: container).maxY, layout.extraLineFragmentRect.maxY))
            let height: CGFloat = expanded ? max(32, min(cap, lines + 8, limit - fixed)) : 32
            let total = fixed + height
            if preferredHeight != total {
                preferredHeight = total
                onHeight?()
            }
            if compact && scroll.documentVisibleRect.minY != 0 {
                scroll.contentView.scroll(to: .zero)
            } else if revealSelection && abs(bounds.height - preferredHeight) < 1 {
                revealSelection = false
                input.scrollRangeToVisible(input.selectedRange())
            }
        }
    }
}
