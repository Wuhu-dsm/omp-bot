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
    var currentModelLabel: String { modelOverride ?? model }
    var completionChanged, onReplace, onSelection: (() -> Void)?
    var presentFiles: @MainActor (NSWindow, @escaping @MainActor ([URL]) -> Void) -> Void = Composer.openFiles
    var badge = ModelBadge() {
        didSet { if oldValue != badge { refreshBar() } }
    }
    var onModel: (() -> Void)? { didSet { refreshBar() } }
    var submitCompletion: (() -> Bool)?
    var suggesting = false { didSet { prompt.isHidden = suggesting || !input.string.isEmpty } }

    func showModel(_ label: String?) {
        guard modelOverride != label else { return }
        modelOverride = label
        refreshBar()
    }

    func textViewDidChangeSelection(_ notification: Notification) {
        onSelection?()
    }
    private(set) lazy var bar = NSHostingView(rootView: controls())
    static let starters: [(title: String, short: String, icon: NianGaoIcon)] = [
        ("检查深色模式下的文字对比度", "检查对比度", .moon),
        ("整理本周的项目更新", "整理周报", .prList),
        ("给一张雨天的街巷照片取名", "照片取名", .compose)
    ]
    let addFile: AttachmentAction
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
            refreshBar()
        }
    }
    private var ready = false
    private var loadingSession = false
    private var editable = false
    var covered = false {
        didSet {
            guard covered != oldValue else { return }
            input.isEditable = editable && !covered
            addFile.isEnabled = editable && !covered
            if covered {
                popover?.close(restore: false)
                toolFocus = nil
            }
            refreshBar()
            updateButton()
        }
    }
    private var stopping = false
    private(set) var interruptible = false
    private var welcome = true
    nonisolated static let compactHeight: CGFloat = 58
    nonisolated static let mainHeight: CGFloat = 112
    nonisolated static func conversationHeight(_ viewport: CGFloat) -> CGFloat {
        if viewport <= 699 { return 84 }
        if viewport <= 768 { return 99 }
        return mainHeight
    }
    let mainDraft: Bool
    private(set) var preferredHeight: CGFloat
    private var revealSelection = false
    var toolFocus: ComposerBar.Tool? { didSet { if oldValue != toolFocus { refreshBar() } } }
    let permissionReader = ComposerPermissionReader()
    var onPermissionChange: ((ComposerPermission) -> Void)?
    var permission: ComposerPermission = .unknown {
        didSet {
            guard oldValue != permission else { return }
            if popover?.kind == .permission { popover?.apply() }
            refreshBar()
            onPermissionChange?(permission)
        }
    }
    var canInspect = true { didSet { if oldValue != canInspect { refreshBar() } } }
    weak var anchor: NSView? { didSet { refreshBar() } }
    weak var popover: ComposerPopover? { didSet { refreshBar() } }

    override var acceptsFirstResponder: Bool { toolFocus != nil }
    override func resignFirstResponder() -> Bool {
        let ok = super.resignFirstResponder()
        if ok { toolFocus = nil }
        return ok
    }

    var startDictation = SystemDictation.start

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        if window !== newWindow { popover?.close(restore: false) }
        super.viewWillMove(toWindow: newWindow)
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        let center = NotificationCenter.default
        center.removeObserver(self, name: NSWindow.didResignKeyNotification, object: nil)
        if let window {
            center.addObserver(self, selector: #selector(deactivate), name: NSWindow.didResignKeyNotification,
                               object: window)
        }
    }

    @objc private func deactivate() {
        popover?.close(restore: false)
        toolFocus = nil
    }

    var limit: CGFloat = 220 { didSet { if oldValue != limit { needsLayout = true } } }
    var onSubmit: ((String) -> Void)?
    var onCancel: (() -> Void)?
    var automatic = false {
        didSet {
            if oldValue == automatic { return }
            input.toolTip = automatic ? "生成中回车侧问，连按两次回车或 ⌥ 回车插话。侧问抽屉可收起或返回。" : nil
            refreshBar()
        }
    }
    var onEdit: ((String) -> Void)?
    var onHeight: (() -> Void)?

    init(_ theme: DesktopAppearance, workspace path: URL, branch name: String, mainDraft: Bool = false) {
        self.mainDraft = mainDraft
        preferredHeight = mainDraft ? Self.mainHeight : Self.compactHeight
        self.theme = theme
        location = ComposerLocation(directory: path, branch: name, look: theme)
        send = SendAction(theme, "发送", style: .send)
        addFile = AttachmentAction(theme, "添加图片或文本文件…", style: .plain)
        addFile.image = NianGaoIcon.plus.image(theme, size: 18)
        surface = Panel(theme, mainDraft ? .tray : .editor)
        super.init(frame: .zero)
        addFile.perform = { [weak self] in self?.chooseAttachments() }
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
        input.setAccessibilityLabel("对话输入")
        input.delegate = self
        input.textStorage?.delegate = self
        input.onFocus = { [weak self] value in
            self?.surface.focused = value
            if value {
                self?.revealSelection = true
                self?.needsLayout = true
            }
        }
        if mainDraft { input.setAccessibilityHelp("按 Tab 浏览模型、权限和上下文，按 Esc 返回输入框") }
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
        install(surface, content)
        bar.matchContainer()
        strip.matchContainer()
        content.install(bar, prompt, scroll, strip)
        startAttachments()
        apply()
    }

    required init?(coder: NSCoder) { nil }

    var holdingSessionTools: Bool { bar.rootView.heldContext != nil }

    // Keep the last row visible while the new session negotiates its own tools.
    // Its labels are presentation only and cannot open the previous session.
    func holdSessionTools() {
        guard !holdingSessionTools else { return }
        send.heldAvailability = send.isEnabled
        addFile.heldAvailability = addFile.isEnabled
        bar.rootView.heldContext = .init(report: usage.report)
    }

    func finishSessionTools() {
        guard holdingSessionTools else { return }
        send.heldAvailability = nil
        addFile.heldAvailability = nil
        bar.rootView = controls()
    }

    func refreshBar() {
        guard !holdingSessionTools else { return }
        bar.rootView = controls()
    }

    private func controls() -> ComposerBar {
        let target = send.actionID
        let active: ComposerBar.Tool?
        if anchor is QuickPicker { active = .model }
        else if popover?.kind == .permission { active = .permission }
        else if anchor is UsageOverlay { active = .context }
        else { active = nil }
        return ComposerBar(usage: usage.onContext == nil || !theme.options.controls.showContext ? nil : usage, addFile: addFile, send: send,
                    model: currentModelLabel, choose: input.isEditable ? onModel : nil,
                    canChoose: badge.selectable && editable && !covered && !interruptible && ready, motion: theme.animatesControls,
                    palette: theme.palette, dark: theme.isDark,
                    badge: badge, look: theme,
                    mainDraft: mainDraft, focus: toolFocus, active: active, canInspect: canInspect && !covered,
                    sendVisible: sendVisible, canDictate: input.isEditable, permission: permission,
                    onPermissions: { [weak self] in self?.presentPermissions(target: target) },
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
        addFile.radius = DesktopMetrics.sendSize / 2
        refreshBar()
        input.textColor = p.ink
        input.insertionPointColor = p.ink
        input.animateCaret = theme.animatesControls
        input.selectedTextAttributes = [.backgroundColor: p.accent.withAlphaComponent(0.28)]
        location.apply(theme)
        for button in [send, addFile] { button.needsDisplay = true }
        updateButton()
        needsLayout = true
    }

    func update(welcome: Bool, editable: Bool, ready: Bool, active: Bool, stopping: Bool,
                model: String?, placeholder: String, target: String? = nil, loadingSession: Bool = false) {
        let caption = model ?? "未配置模型"
        let refresh = self.ready != ready || self.editable != editable || self.model != caption ||
            input.isEditable != (editable && !covered) || interruptible != active ||
            send.actionID != target
        if send.actionID != target { popover?.close() }
        send.actionID = target
        self.welcome = welcome
        self.ready = ready
        self.loadingSession = loadingSession
        self.stopping = stopping
        self.editable = editable
        self.model = caption
        interruptible = active
        addFile.isEnabled = editable && !covered
        if prompt.stringValue != placeholder {
            prompt.stringValue = placeholder
            if mainDraft { input.setAccessibilityLabel(placeholder) }
        }
        if refresh {
            input.isEditable = editable && !covered
            refreshBar()
        }
        location.isHidden = !welcome
        updateButton()
        needsLayout = true
    }

    func replace(_ text: String, sideCommand: Bool = false) {
        toolFocus = nil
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
        toolFocus = nil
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
        // Selection drops editing access until the new lease arrives. A real
        // stop action can still appear immediately once the window owns it.
        if loadingSession && !interruptible { return }
        if interruptible && send.heldAvailability != nil { send.heldAvailability = nil }
        let face: SendPresentation
        if interruptible { face = .stop }
        else if surface.embedded { face = .save }
        else if !editable { face = .locked }
        else { face = mainDraft || nonempty ? .send : .hidden }
        send.present(face, stopping: stopping)
        if previous != sendVisible { refreshBar() }
    }

    override func layout() {
        super.layout()
        let width = bounds.width, shelf = attachments.height
        let viewport = window?.contentView?.bounds.height ?? .greatestFiniteMagnitude
        let mainHeight = welcome ? Self.mainHeight : Self.conversationHeight(viewport)
        let inset: CGFloat = mainDraft && mainHeight == 84 ? 9 : 13
        let fixed = (mainDraft ? mainHeight : Self.compactHeight) - 32 + shelf
        let cap = min(192, floor(viewport * (welcome && viewport <= 585 ? 0.15 : 0.24)))
        surface.frame = bounds
        content.frame = bounds
        strip.isHidden = shelf == 0
        strip.place(16, 9, width - 32, shelf)
        bar.place(0, bounds.height - 32 - inset, width, 32)
        // Only the conversation composer owns a permanent tool row. A queued
        // edit or side question keeps its existing compact line and actions.
        let leading: CGFloat = mainDraft ? 21 : 53
        let trailing: CGFloat = mainDraft ? 21 : (sendVisible ? 89 : 53)
        let textHeight = max(32, min(cap, bounds.height - fixed))
        scroll.place(leading, shelf + inset, width - leading - trailing, textHeight)
        prompt.placeLine(x: leading, centerY: scroll.frame.minY + 16, width: scroll.bounds.width)
        input.setFrameSize(NSSize(width: scroll.contentSize.width, height: max(32, input.frame.height)))
        if let layout = input.layoutManager, let container = input.textContainer {
            input.badges.update(in: input, ranges: input.chipRanges().sorted { $0.location < $1.location },
                                theme: theme, layout: layout)
            layout.ensureLayout(for: container)
            input.badges.position(in: input, layout: layout, container: container)
            let lines = ceil(max(layout.usedRect(for: container).maxY, layout.extraLineFragmentRect.maxY))
            let height = max(32, min(cap, lines + 8, limit - fixed))
            let total = fixed + height
            if preferredHeight != total {
                preferredHeight = total
                onHeight?()
            }
            if lines + 8 <= textHeight && scroll.documentVisibleRect.minY != 0 {
                scroll.contentView.scroll(to: .zero)
            } else if revealSelection && abs(bounds.height - preferredHeight) < 1 {
                revealSelection = false
                input.scrollRangeToVisible(input.selectedRange())
            }
        }
    }
}
