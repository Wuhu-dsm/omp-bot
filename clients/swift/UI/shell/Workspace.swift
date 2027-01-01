import AppKit
import OmpClient

final class Workspace: Plane {
    let look: DesktopAppearance
    let rail: NavigationRail
    lazy var divider = SidebarDivider(self)
    let sidebar: Sidebar
    let transcript: TranscriptView
    lazy var reading = ReadingTools(self)
    let aside: AsidePanel
    let editor: Composer
    var shortcuts: ShortcutPanel?
    weak var quickPicker: QuickPicker? {
        didSet {
            if quickPicker != nil || editor.anchor === oldValue { editor.anchor = quickPicker }
        }
    }
    weak var composerPopup: ComposerPopover?
    weak var settingsPanel: SettingsPanel?
    var showSettings: ((SettingsRoute) -> Bool)?
    var shortcutsDefault: DesktopShortcuts?
    weak var sessionSheet: SessionSheet?
    lazy var completions = Completions(self)
    lazy var outbox = Outbox(self)
    let card: DecisionCard
    let error: Banner
    let status: StatusBar
    let connectionLine = ConnectionLine(frame: .zero)
    let cat: CatboyView
    let portraitActivity = PortraitActivity()
    let nameplate: PortraitName
    let portraitShadow = PortraitShadow()
    let greeting = caption("今天想做点什么？")
    lazy var starters = WelcomeStarters(editor: editor)
    var changingSpace = false { didSet { needsLayout = true } }
    var fullScreen = false
    var titleTravel: CGFloat = 0 { didSet { needsLayout = true } }
    var lightsEdge: CGFloat = 0
    let backdrop = WorkspaceChrome()
    let veil = NSButton()
    let profileVeil = NSButton()
    let previewFocus = PreviewFocus()
    let strip: ConversationHeading
    let inspector: Inspector
    private(set) var state = WorkspaceState()
    private var wantsSidebar = true
    var overlay = false
    private var expanded = true
    private var resumeInput: NSRange?
    private var returnToFilter = false
    private var pendingArrival = false
    var narrow: Bool { DesktopMetrics.narrow(bounds.width) }
    var titleHeight: CGFloat { DesktopMetrics.titleHeight(bounds.height) }
    var showSidebar: Bool {
        if content?.presented == true && content?.expanded == true { return false }
        return narrow ? overlay : wantsSidebar
    }
    var showInspector = false
    var inspectorFloats = false
    var profileIsFloating: Bool { inspectorFloats && (showInspector || drawer > 0) }
    private var progressTools = [ToolProgress]()
    private var progressHasReply = false
    var wasNarrow: Bool?
    var coverLeft: Bool { narrow && (overlay || side > 0) }
    var coverRight: Bool { !inspectorFloats && bounds.width < 1140 && (showInspector || drawer > 0) }
    var profileInset: CGFloat { !inspectorFloats && bounds.width >= 1140 ? (360 * drawer).rounded() : 0 }
    var shielded: Bool { coverLeft || coverRight || profileIsFloating }
    // A docked drawer keeps its full width while its reserved inset slides.
    // Even an inline drawer overlaps the card until the two edges settle.
    var coveringContent: Bool {
        guard let content else { return false }
        if !content.presented { return exposure > 0 }
        return exposure < 1 || content.coversInput || content.zooming
    }
    private var animating: Bool {
        state.focused && look.animatesControls && !inLiveResize
    }
    var side: CGFloat = 1 { didSet { needsLayout = true } }
    var drawer: CGFloat = 0 { didSet { needsLayout = true } }
    var content: ContentDrawer?
    var exposure: CGFloat = 0 { didSet { needsLayout = true } }
    var enlargement: CGFloat = 0 { didSet { needsLayout = true } }
    var suggestions: CGFloat = 0 { didSet { needsLayout = true } }
    var welcome: CGFloat = 1 { didSet { needsLayout = true } }
    private var arrival: CGFloat = 1 { didSet { transcript.alphaValue = arrival } }
    var draftHeight: CGFloat = 0 { didSet { needsLayout = true } }

    private let motion = WorkspaceMotion()

    var onChoice: ((Choice) -> Void)?
    var onNewWindow: (() -> Void)?
    var onHome: (() -> Void)?
    var onStop: (() -> Void)?
    var onRetry: (() -> Void)?
    var onForget: (() -> Void)?

    init(_ look: DesktopAppearance, workspace path: URL, branch: String) {
        self.look = look
        rail = NavigationRail(look)
        nameplate = PortraitName(look)
        sidebar = Sidebar(look)
        transcript = TranscriptView(look)
        editor = Composer(look, workspace: path, branch: branch, mainDraft: true)
        aside = AsidePanel(look, path: path)
        inspector = Inspector(look, path: path, branch: branch)
        card = DecisionCard(look)
        error = Banner(look)
        status = StatusBar(look, usage: editor.usage)
        cat = CatboyView(look)
        strip = ConversationHeading(look, location: editor.location)
        super.init(frame: .zero)
        wantsLayer = true
        backdrop.wantsLayer = true
        backdrop.passesClicks = true
        addSubview(backdrop)
        status.isHidden = true
        status.contextAnchor = editor
        transcript.onOpenToolResult = { [weak self] result in self?.openToolResult(result) }
        editor.input.allowsFocus = { [weak self] in self?.settingsPanel == nil }
        backdrop.install(transcript, connectionLine, strip, greeting, starters, editor, outbox, card, error,
                         completions, status, veil, sidebar, rail, divider, rail.hint, profileVeil, inspector,
                         nameplate, portraitShadow, cat, inspector.profileEdit)
        cat.onDisplayFrame = { [weak self] now in
            guard let self, !nameplate.isHidden else { return }
            nameplate.broadcast.tick(at: now)
        }
        editor.onPermissionChange = { [weak self] value in self?.inspector.permission(value) }
        for pane in [aside as ContentDrawer, reading.drawer] {
            backdrop.addSubview(pane, positioned: .below, relativeTo: veil)
            pane.onPresent = { [weak self, weak pane] in
                guard let self else { return }
                if pane === aside { reading.close(focus: false) } else { aside.close() }
                divider.cancelDrag()
                if narrow { overlay = false; previewSidebar(0) }
                closeInspector(duration: 0)
                syncNavigation()
                completions.dismiss()
            }
            pane.onChange = { [weak self] in self?.resizeDrawer($0) }
        }
        aside.onHome = { [weak self] in self?.window?.makeFirstResponder(self?.editor.input) }
        reading.localText = { [weak editor] url in editor?.localText(url) }
        bindNavigation()
        draftHeight = editor.preferredHeight
        editor.onHeight = { [weak self] in
            guard let self else { return }
            let height = editor.preferredHeight
            animate(DesktopMotion.inputDuration, (\.draftHeight, height))
        }
        error.onLayout = { [weak self] in self?.needsLayout = true }
        card.onLayout = { [weak self] in self?.needsLayout = true }
        card.onChoice = { [weak self] action in
            guard let self else { return }
            if case .setup(let value) = action {
                if card.setupAvailable, showSettings?(.setup) == true { return }
                expanded = value
                update(state)
            } else { onChoice?(action) }
        }
        sidebar.onCreate = { [weak self] in self?.onHome?() }
        sidebar.onSettings = { [weak self] in
            guard let self, !backdrop.coveredByPanel, showSettings?(.settings) != true else { return }
            toggleInspector(appearance: true)
        }
        inspector.onClose = { [weak self] in self?.closeInspector() }
        inspector.onReveal = { [weak self] id in
            guard let self else { return }
            if profileIsFloating || coverRight { closeInspector() }
            transcript.reveal(id)
        }
        inspector.onStop = { [weak self] in self?.onStop?() }
        inspector.onRetry = { [weak self] in self?.onRetry?() }
        inspector.onForget = { [weak self] in self?.onForget?() }
        look.onChange = { [weak self] in self?.apply() }
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(accessibilityChanged),
            name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil)
        apply()
        update(state)
    }

    required init?(coder: NSCoder) { nil }

    @objc private func accessibilityChanged() {
        apply()
    }

    func animate(_ duration: TimeInterval, _ targets: (WorkspaceMotion.Axis, CGFloat)...) {
        motion.move(self, seconds: animating ? duration : 0, to: targets)
    }

    private func settle() {
        // AppKit can briefly remove focus during a system full-screen transition.
        motion.stop(except: look.animatesControls ? \.titleTravel : nil)
        pendingArrival = false
        if !look.animatesControls { titleTravel = fullScreen ? 1 : 0 }
        side = showSidebar ? 1 : 0
        drawer = showInspector ? 1 : 0
        exposure = content?.presented == true ? 1 : 0
        enlargement = content?.expanded == true ? 1 : 0
        suggestions = completions.isHidden ? 0 : 1
        welcome = state.welcome ? 1 : 0
        arrival = 1
        draftHeight = editor.preferredHeight
    }

    private func protectFilter() {
        guard let window, !backdrop.coveredByPanel else { return }
        if coverRight {
            if sidebar.filtering {
                returnToFilter = true
                window.makeFirstResponder(nil)
            }
            if showInspector, !inspector.isHidden, let first = window.firstResponder as? NSView,
               first.isDescendant(of: rail) || first.isDescendant(of: sidebar) || first === divider {
                window.makeFirstResponder(inspector.host)
            } else if returnToFilter && showInspector && !inspector.isHidden && window.firstResponder === window {
                window.makeFirstResponder(inspector.host)
            }
        } else if returnToFilter {
            returnToFilter = false
            if !narrow && showSidebar && window.firstResponder === window {
                window.makeFirstResponder(sidebar.filter)
            }
        }
    }

    func protectControls() {
        protectFilter()
        let covered = shielded || content?.coversInput == true
        // Closing a reader returns focus immediately, but its fading frame
        // must be gone before a newly arrived approval starts counting.
        card.covered = covered || coveringContent || backdrop.coveredByPanel
        if covered || (backdrop.coveredByPanel && editor.anchor == nil) {
            editor.toolFocus = nil
        }
        guard covered != editor.covered else { return }
        let input = editor.input
        if covered && window?.firstResponder === input {
            resumeInput = input.selectedRange()
            window?.makeFirstResponder(nil)
        }
        if covered { completions.dismiss() }
        editor.covered = covered
        if !covered, let range = resumeInput {
            resumeInput = nil
            if input.isEditable, let window, window.firstResponder === window || window.firstResponder == nil {
                window.makeFirstResponder(input)
                if NSMaxRange(range) <= input.string.utf16.count { input.setSelectedRange(range) }
            }
        }
    }

    func apply() {
        if !animating { settle() }
        appearance = NSAppearance(named: look.isDark ? .darkAqua : .aqua)
        window?.childWindows?.compactMap { $0 as? GalleryPanel }.forEach { $0.apply(look) }
        (window?.attachedSheet as? AttachmentPreview)?.apply(look)
        let p = look.palette
        layer?.backgroundColor = p.stock.cgColor
        rail.apply()
        strip.apply()
        cat.appearanceChanged()
        updatePortrait()
        nameplate.broadcast.apply()
        refreshBroadcast()
        nameplate.needsDisplay = true
        nameplate.needsLayout = true
        portraitShadow.apply(look.palette)
        greeting.alignment = .center
        greeting.textColor = p.ink
        starters.refresh()
        sidebar.apply()
        transcript.apply()
        editor.apply()
        completions.apply()
        outbox.redraw()
        status.apply()
        connectionLine.title.font = look.font(.captionStrong)
        connectionLine.title.textColor = p.ink
        inspector.apply()
        aside.apply()
        reading.drawer.apply()
        reading.search?.apply()
        shortcuts?.apply()
        quickPicker?.apply()
        composerPopup?.apply()
        settingsPanel?.apply()
        sessionSheet?.apply()
        error.apply()
        card.apply()
        needsLayout = true
    }

    func update(_ value: WorkspaceState) {
        let stageChanged = value.welcome != state.welcome
        let switched = value.selected != state.selected
        let lostFocus = state.focused && !value.focused
        let finished = !switched && value.active?.state == .completed && state.active?.state.inFlight == true &&
            state.active?.id == value.active?.id
        dismissInvalidPanels(for: value, switched: switched, lostFocus: lostFocus)
        if switched || lostFocus || stageChanged {
            editor.location.dismiss()
            editor.toolFocus = nil
        }
        if switched {
            resumeInput = nil
            returnToFilter = false
            pendingArrival = !value.welcome && !value.waitingForReceipt
            if !pendingArrival { animate(0, (\.arrival, 1)) }
            card.update(nil)
        }
        if switched || value.active?.id != state.active?.id {
            progressTools.removeAll(keepingCapacity: true)
            progressHasReply = false
        }
        state = value
        if switched {
            closeInspectorIfFloating()
            inspector.updateActivity(lines: [], usage: nil, provider: nil)
        }
        if value.approval != nil || value.review != nil { closeInspectorIfFloating() }
        sidebar.setFocused(value.focused)
        aside.update(value)
        transcript.isHidden = value.welcome
        let request = value.card(expanded: expanded && !card.setupAvailable)
        if lostFocus { divider.cancelDrag(); card.cancelTakeover(); settle() }
        card.waiting = value.active?.state == .waiting
        if request?.token != nil {
            pendingArrival = false
            animate(0, (\.welcome, 0), (\.arrival, 1))
        } else {
            if stageChanged { animate(0.24, (\.welcome, value.welcome ? 1 : 0)) }
            if pendingArrival && !value.loading {
                pendingArrival = false
                if animating { animate(0, (\.arrival, 0.08)) }
                animate(0.24, (\.arrival, 1))
            }
        }
        card.update(request, canApprove: value.canApprove)
        editor.canInspect = value.approval == nil && value.review == nil
        editor.attachments.workspace = value.service?.workspace
        editor.update(welcome: value.welcome, editable: value.editable,
                      ready: value.canSend && !value.waitingForReceipt && value.approval == nil && value.review == nil,
                      active: value.interruptible,
                      stopping: value.active?.state == .cancelling,
                      model: value.connected ? value.service?.model : "未连接",
                      placeholder: value.placeholder,
                      target: value.interruptible ? value.active?.id : value.selected,
                      loadingSession: value.selected != nil && value.loading)
        if finished, let turn = value.active?.id, value.focused && value.connected { completions.finished(turn) }
        syncNavigation()
        updatePortrait(finished: finished)
        outbox.update(value)
        inspector.update(value)
        refreshBroadcast()
        status.update(value.service, connected: value.connected)
        completions.modelsMenu.sync()
        needsLayout = true
    }

    func updateActivity(active: Run?, tools: [ToolProgress], bytes: Int, sequence: Int) {
        progressTools = active?.id == state.active?.id ? tools : []
        progressHasReply = active?.id == state.active?.id && bytes > 0 && sequence > 0
        refreshBroadcast()
    }

    func refreshInspectorActivity() {
        guard showInspector, !state.loading else { return }
        inspector.updateActivity(lines: transcript.lines, usage: editor.usage.report,
                                 provider: editor.badge.provider, model: editor.currentModelLabel)
    }

    private func refreshBroadcast() {
        let previousWidth = nameplate.nameWidth
        let showedStage = nameplate.hasStage
        let stage = PortraitStage.current(state, run: state.active, tools: progressTools, hasReply: progressHasReply)
        nameplate.update(stage, motion: animating)
        if nameplate.nameWidth != previousWidth || nameplate.hasStage != showedStage { needsLayout = true }
    }

    func list(_ runs: [Run], titles: [String: String]) {
        let page = state.welcome ? nil : state.selected
        sidebar.update(runs, current: page, names: titles)
        inspector.list(runs, current: page, names: titles)
        strip.updatePage(page, titles: titles)
        rail.chat.pending = state.approval != nil || runs.contains { $0.sidebarStatus == .waiting }
    }

    func setFullScreen(_ enabled: Bool) {
        fullScreen = enabled
        motion.move(self, seconds: look.animatesControls ? 0.32 : 0,
                    to: [(\.titleTravel, enabled ? 1 : 0)])
    }

    // AppKit can suspend the display link when a space is removed mid-spring.
    func restoreWindowedTitle() {
        fullScreen = false
        changingSpace = false
        motion.move(self, seconds: 0, to: [(\.titleTravel, 0)])
    }

    func revealPanels() {
        syncNavigation()
        protectControls()
        animate(DesktopMotion.panelDuration, (\.side, showSidebar ? 1 : 0))
        animate(0.46, (\.drawer, showInspector ? 1 : 0))
    }

    func previewSidebar(_ amount: CGFloat) {
        animate(0, (\.side, amount))
        needsLayout = true
    }

    func restoreSidebar() {
        animate(DesktopMotion.panelDuration, (\.side, showSidebar ? 1 : 0))
        needsLayout = true
    }

    func resizeForCompletions() {
        animate(DesktopMotion.suggestionsDuration, (\.suggestions, completions.isHidden ? 0 : 1))
        needsLayout = true
    }

    private func resizeDrawer(_ pane: ContentDrawer) {
        if content !== pane {
            content?.isHidden = true
            content = pane
        }
        if !pane.presented && (!animating || exposure == 0) { pane.isHidden = true }
        if !pane.presented || pane.expanded { closeInspectorIfFloating() }
        animate(DesktopMotion.panelDuration, (\.exposure, pane.presented ? 1 : 0),
                (\.enlargement, pane.presented ? (pane.expanded ? 1 : 0) : enlargement),
                (\.side, showSidebar ? 1 : 0))
        syncNavigation()
        protectControls()
        needsLayout = true
    }

    func focusSelectedEditor() {
        let input = editor.input
        guard state.editable else { return }
        if input.isEditable {
            window?.makeFirstResponder(input)
        } else if shielded && !overlay && !showInspector && content?.coversInput != true {
            // The selected draft is ready before the narrow sidebar finishes sliding away.
            resumeInput = input.selectedRange()
        }
    }

    @objc func dismissOverlay() {
        if profileIsFloating || coverRight && showInspector {
            closeInspector()
            return
        } else if overlay {
            overlay = false
        } else { return }
        revealPanels()
    }

    func toggleSidebar() {
        guard !backdrop.coveredByPanel else { return }
        divider.cancelDrag()
        if narrow {
            overlay.toggle()
            if overlay {
                aside.close()
                reading.close()
                closeInspector(duration: 0)
                animate(0, (\.exposure, 0))
            }
        } else {
            if coverRight || profileIsFloating { closeInspector() }
            wantsSidebar.toggle()
        }
        revealPanels()
    }

    override func setFrameSize(_ newSize: NSSize) {
        if newSize != bounds.size { divider.cancelDrag() }
        super.setFrameSize(newSize)
    }

    override func didAddSubview(_ subview: NSView) {
        super.didAddSubview(subview)
        if subview is DesktopOverlay { divider.cancelDrag(); protectControls() }
    }

    override func willRemoveSubview(_ subview: NSView) {
        super.willRemoveSubview(subview)
        if subview is DesktopOverlay { needsLayout = true }
    }

    override func layout() {
        super.layout()
        placeWorkspace()
    }
}
