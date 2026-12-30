import AppKit
import OmpClient

final class Workspace: Plane {
    let look: DesktopAppearance
    let scenery: SceneryView
    let navigationGlass: NavigationGlassHost
    let sidebar: Sidebar
    let transcript: TranscriptView
    lazy var reading = ReadingTools(self)
    let aside: AsidePanel
    let editor: Composer
    var shortcuts: ShortcutPanel?
    lazy var completions = Completions(self)
    lazy var outbox = Outbox(self)
    let card: DecisionCard
    let error: Banner
    let status: StatusBar
    let connectionLine = ConnectionLine(frame: .zero)
    let cat: CatboyView
    private(set) lazy var heading = HeadingHost(rootView: titleControls())
    var changingSpace = false { didSet { needsLayout = true } }
    private var fullScreen = false
    private var titleTravel: CGFloat = 0 { didSet { needsLayout = true } }
    private var lightsEdge: CGFloat = 0
    let backdrop = WorkspaceChrome()
    private let veil = NSButton()
    private let strip: ConversationHeading
    private let sky = Wash()
    private let railStrip = TitleStrip()
    private let inspector: Inspector
    private(set) var state = WorkspaceState()
    private var wantsSidebar = true
    private var overlay = false
    private var expanded = true
    private var resumeInput: NSRange?
    private var pendingArrival = false
    private var narrow: Bool { bounds.width < 840 }
    private var showSidebar: Bool { narrow ? overlay : wantsSidebar }
    private var showInspector = false
    private var wasNarrow: Bool?
    private var shielded: Bool { narrow && (overlay || side > 0) }
    private var animating: Bool {
        state.focused && look.animatesControls && !inLiveResize
    }
    private var side: CGFloat = 1 { didSet { needsLayout = true } }
    private var drawer: CGFloat = 0 { didSet { needsLayout = true } }
    private var content: ContentDrawer?
    private var exposure: CGFloat = 0 { didSet { needsLayout = true } }
    private var enlargement: CGFloat = 0 { didSet { needsLayout = true } }
    private var suggestions: CGFloat = 0 { didSet { needsLayout = true } }
    private var preferredPanelWidth: CGFloat { inspector.showingAppearance ? 286 : 252 }
    private var panelWidth: CGFloat = 252 { didSet { needsLayout = true } }
    private var welcome: CGFloat = 1 { didSet { needsLayout = true } }
    private var arrival: CGFloat = 1 { didSet { transcript.alphaValue = arrival } }
    private var draftHeight: CGFloat = 0 { didSet { needsLayout = true } }
    private var visibility: CGFloat = 1 {
        didSet {
            backdrop.alphaValue = visibility
            backdrop.isHidden = visibility == 0
            protectControls()
        }
    }

    private let motion = WorkspaceMotion()

    var onChoice: ((Choice) -> Void)?
    var onNewWindow: (() -> Void)?
    var onHome: (() -> Void)?
    var onStop: (() -> Void)?
    var onRetry: (() -> Void)?
    var onForget: (() -> Void)?

    init(_ look: DesktopAppearance, workspace path: URL, branch: String) {
        self.look = look
        scenery = SceneryView(look)
        navigationGlass = NavigationGlassHost(look)
        sidebar = Sidebar(look, workspace: path.lastPathComponent)
        transcript = TranscriptView(look)
        editor = Composer(look, workspace: path, branch: branch)
        aside = AsidePanel(look, path: path)
        inspector = Inspector(look, path: path, branch: branch)
        card = DecisionCard(look)
        error = Banner(look)
        status = StatusBar(look, usage: editor.usage)
        cat = CatboyView(look)
        strip = ConversationHeading(look, workspace: path.lastPathComponent, scenery: scenery)
        super.init(frame: .zero)
        wantsLayer = true
        backdrop.passesClicks = true
        install(scenery, backdrop)
        sky.wantsLayer = true
        status.contextAnchor = editor.bar
        backdrop.install(sky, transcript, connectionLine, cat, editor, outbox, card, error, inspector, strip, veil, navigationGlass, sidebar, railStrip, status, completions)
        for pane in [aside as ContentDrawer, reading.drawer] {
            backdrop.addSubview(pane, positioned: .below, relativeTo: veil)
            pane.onPresent = { [weak self, weak pane] in
                guard let self else { return }
                if pane === aside { reading.close(focus: false) } else { aside.close() }
                dismissOverlay()
                if showInspector {
                    showInspector = false
                    sidebar.settingsSelected = false
                    animate(0, (\.drawer, 0))
                }
                completions.dismiss()
            }
            pane.onChange = { [weak self] in self?.resizeDrawer($0) }
        }
        aside.onHome = { [weak self] in self?.window?.makeFirstResponder(self?.editor.input) }
        reading.localText = { [weak editor] url in editor?.localText(url) }
        editor.completionSecretNames = { [weak editor] in editor?.secretNames ?? [] }
        heading.matchContainer()
        railStrip.install(heading)
        veil.isBordered = false
        veil.isTransparent = true
        veil.wantsLayer = true
        veil.setAccessibilityLabel("关闭侧边栏")
        veil.target = self
        veil.action = #selector(dismissOverlay)
        draftHeight = editor.preferredHeight
        scenery.onImmersiveChange = { [weak self] enabled in
            guard let self else { return }
            backdrop.suspended = enabled
            if !enabled { backdrop.isHidden = false }
            protectControls()
            animate(0.23, (\.visibility, enabled ? 0 : 1))
        }
        transcript.onReadingLayout = { [weak self] in self?.updateReadingMask() }
        transcript.onBackdrop = { [weak self] point in
            guard let self else { return }
            scenery.click(at: scenery.convert(point, from: transcript))
        }
        cat.onTripleClick = { [weak scenery] in scenery?.triggerEgg() }
        editor.onHeight = { [weak self] in
            guard let self else { return }
            let height = editor.preferredHeight
            animate(GlassMotion.inputDuration, (\.draftHeight, height))
        }
        error.onLayout = { [weak self] in self?.needsLayout = true }
        card.onLayout = { [weak self] in self?.needsLayout = true }
        card.onChoice = { [weak self] action in
            guard let self else { return }
            if case .setup(let value) = action {
                expanded = value
                update(state)
            } else { onChoice?(action) }
        }
        sidebar.onCreate = { [weak self] in self?.onHome?() }
        sidebar.onSettings = { [weak self] in self?.toggleInspector(appearance: true) }
        inspector.onPreview = { [weak scenery] in scenery?.toggleImmersive() }
        inspector.onClue = { [weak scenery] in scenery?.triggerEgg() }
        inspector.onClose = { [weak self] in
            guard let self else { return }
            toggleInspector(appearance: inspector.showingAppearance)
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
        look.clock.motion = look.animatesControls
        look.clock.appearanceChanged()
        apply()
    }

    private func animate(_ duration: TimeInterval, _ targets: (WorkspaceMotion.Axis, CGFloat)...) {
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
        panelWidth = preferredPanelWidth
        welcome = state.welcome ? 1 : 0
        arrival = 1
        draftHeight = editor.preferredHeight
        visibility = backdrop.suspended ? 0 : 1
        layer?.removeAnimation(forKey: "palette")
    }

    private func protectControls() {
        let covered = backdrop.suspended || visibility < 1 || shielded || content?.coversInput == true
        card.covered = covered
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
        if look.hasScenery { layer?.removeAnimation(forKey: "palette") }
        if !animating { settle() }
        else if !look.hasScenery && layer?.backgroundColor != look.palette.stock.cgColor && card.state?.token == nil {
            let fade = CATransition()
            fade.duration = 0.2
            fade.type = .fade
            fade.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            layer?.add(fade, forKey: "palette")
        }
        appearance = NSAppearance(named: look.isDark ? .darkAqua : .aqua)
        window?.childWindows?.compactMap { $0 as? GalleryPanel }.forEach { $0.apply(look) }
        layer?.backgroundColor = look.palette.stock.cgColor
        let p = look.palette
        sky.isHidden = !look.hasScenery && (look.reduceTransparency ||
            NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency ||
            NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast)
        sky.gradient.startPoint = CGPoint(x: 0, y: 0)
        sky.gradient.endPoint = CGPoint(x: look.hasScenery ? 0 : 0.8, y: 1)
        sky.gradient.colors = look.hasScenery ?
            [p.stock.withAlphaComponent(look.isDark ? 0.70 : 0.46).cgColor, p.stock.withAlphaComponent(0).cgColor] :
            [p.prism[2].withAlphaComponent(look.isDark ? 0.065 : 0.085).cgColor,
             p.stock.withAlphaComponent(0).cgColor,
             p.prism[1].withAlphaComponent(look.isDark ? 0.065 : 0.055).cgColor]
        heading.rootView = titleControls()
        strip.apply()
        navigationGlass.apply(look)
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
        if switched || value.approval != nil || value.review != nil || !value.editable || !value.connected || lostFocus {
            completions.dismiss()
        }
        if switched || value.approval != nil || value.review != nil || !value.editable && shortcuts?.page == .history {
            closeShortcuts(focus: false)
        }
        if switched || value.approval != nil || value.review != nil {
            status.closeUsage(restoreFocus: false)
            reading.close(focus: false)
            aside.close(focus: false)
        }
        if switched {
            resumeInput = nil
            pendingArrival = !value.welcome && !value.waitingForReceipt
            if !pendingArrival { animate(0, (\.arrival, 1)) }
            card.update(nil)
            layer?.removeAnimation(forKey: "palette")
        }
        state = value
        sidebar.setFocused(value.focused)
        aside.update(value)
        transcript.isHidden = value.welcome
        let request = value.card(expanded: expanded)
        if lostFocus { settle() }
        if request?.token != nil {
            scenery.revealWorkspace()
            layer?.removeAnimation(forKey: "palette")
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
        editor.update(welcome: value.welcome, editable: value.editable,
                      ready: value.canSend && !value.waitingForReceipt, active: value.interruptible,
                      stopping: value.active?.state == .cancelling,
                      chatOnly: value.service?.chatOnly == true,
                      model: value.connected ? value.service?.model : "未连接",
                      placeholder: value.placeholder)
        if finished, let turn = value.active?.id, value.focused && value.connected { completions.finished(turn) }
        outbox.update(value)
        inspector.update(value)
        status.update(value.service, connected: value.connected)
        needsLayout = true
    }

    func list(_ runs: [Run], titles: [String: String]) {
        sidebar.update(runs, current: state.selected, names: titles)
        strip.page = state.selected.map { titles[$0] ?? "会话 · " + String($0.prefix(8)) } ?? "新建会话"
        window?.title = "catboy · " + strip.page
    }

    private func titleControls() -> WindowHeading {
        WindowHeading(look, expanded: showSidebar,
                      home: { [weak self] in self?.onHome?() },
                      newWindow: { [weak self] in self?.onNewWindow?() },
                      toggleSidebar: { [weak self] in self?.toggleSidebar() })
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

    private func revealPanels() {
        sidebar.settingsSelected = showInspector && inspector.showingAppearance
        protectControls()
        if heading.rootView.expanded != showSidebar { heading.rootView = titleControls() }
        animate(GlassMotion.panelDuration, (\.side, showSidebar ? 1 : 0), (\.drawer, showInspector ? 1 : 0),
                (\.panelWidth, preferredPanelWidth))
    }

    func resizeForCompletions() {
        animate(GlassMotion.inputDuration, (\.suggestions, completions.isHidden ? 0 : 1))
        needsLayout = true
    }

    private func resizeDrawer(_ pane: ContentDrawer) {
        if content !== pane {
            content?.isHidden = true
            content = pane
        }
        if !pane.presented && (!animating || exposure == 0) { pane.isHidden = true }
        animate(GlassMotion.panelDuration, (\.exposure, pane.presented ? 1 : 0),
                (\.enlargement, pane.presented ? (pane.expanded ? 1 : 0) : enlargement))
        protectControls()
        needsLayout = true
    }

    func toggleInspector(appearance: Bool = false) {
        aside.close()
        reading.close()
        let switching = inspector.showingAppearance != appearance
        if drawer == 0 { animate(0, (\.panelWidth, appearance ? 286 : 252)) }
        showInspector = !showInspector || switching
        if switching { inspector.showingAppearance = appearance }
        if narrow { overlay = false }
        revealPanels()
    }

    func focusSelectedEditor() {
        let input = editor.input
        guard state.editable else { return }
        if input.isEditable {
            window?.makeFirstResponder(input)
        } else if shielded && !overlay && !backdrop.suspended &&
                    visibility == 1 && content?.coversInput != true {
            // The selected draft is ready before the narrow sidebar finishes sliding away.
            resumeInput = input.selectedRange()
        }
    }

    @objc func dismissOverlay() {
        guard overlay else { return }
        overlay = false
        revealPanels()
    }

    func toggleSidebar() {
        if narrow {
            overlay.toggle()
            if overlay { showInspector = false }
        } else { wantsSidebar.toggle() }
        revealPanels()
    }

    func handle(_ event: NSEvent) -> Bool {
        guard event.type == .keyDown, !editor.input.hasMarkedText(), window?.attachedSheet == nil else { return false }
        if status.usage.isPresented {
            if event.keyCode == 53 { status.closeUsage(); return true }
            // Leave standard controls and window shortcuts to AppKit, without rerouting them to chat.
            return false
        }
        if event.keyCode == 53 && completions.handle(event) { return true }
        if aside.presented {
            if let input = window?.firstResponder as? NSTextView, input.hasMarkedText() { return false }
            if event.keyCode == 53 { aside.close(); return true }
            if let target = window?.firstResponder as? NSView, target.isDescendant(of: aside) { return false }
        }
        if let shortcuts { return shortcuts.handle(event) }
        if reading.search != nil { return reading.handle(event) }
        if backdrop.suspended { return scenery.handleKey(event) }
        if outbox.draft?.input.hasMarkedText() == true { return false }
        return routeKey(event, shielded: shielded, inspector: inspector, showInspector: showInspector)
    }

    override func layout() {
        super.layout()
        let w = bounds.width, h = bounds.height
        if narrow != wasNarrow {
            wasNarrow = narrow
            overlay = false
            if heading.rootView.expanded != showSidebar { heading.rootView = titleControls() }
            animate(0, (\.side, showSidebar ? 1 : 0))
        }
        let rail = min(286, max(252, (w * 0.183 / 2).rounded() * 2))
        let visibleSide = (rail * side).rounded()
        let left = narrow ? 0 : visibleSide
        func panelSize(_ requested: CGFloat, left: CGFloat) -> CGFloat {
            min(requested, max(0, w - left - 416))
        }
        let panel = panelSize(panelWidth, left: left)
        let inset = (panel * drawer).rounded()
        let floor = h - GlassMetrics.footer
        let right = inset + (content?.position(left: left, rail: narrow ? 0 : rail, width: w - left - inset,
                                              bottom: floor, progress: exposure, zoomLevel: enlargement) ?? 0)
        let area = w - left - right
        backdrop.frame = bounds
        scenery.frame = bounds
        sky.place(0, 0, w, look.hasScenery ? 110 : h)
        scenery.workspaceRight = right > 0 ? w - right : nil
        protectControls()
        veil.isHidden = !shielded
        if shielded {
            veil.place(0, 0, w, floor)
            veil.layer?.backgroundColor = look.palette.scrim.withAlphaComponent(look.palette.scrim.alphaComponent * side).cgColor
        }
        let gutter = GlassMetrics.gutter
        sidebar.isHidden = visibleSide == 0
        navigationGlass.position(in: bounds.size, rail: rail, visible: visibleSide)
        sidebar.place(visibleSide - rail, 40, rail, floor - 40)
        status.place(0, floor, w, GlassMetrics.footer)
        inspector.isHidden = inset == 0
        inspector.place(w - inset, gutter, panel - gutter, floor - 2 * gutter)
        if !changingSpace && !fullScreen && titleTravel == 0, let window, !window.styleMask.contains(.fullScreen) {
            lightsEdge = HeadingHost.lightsEdge(in: window)
        }
        let normal = max(8, lightsEdge + 5)
        let leading = normal + (8 - normal) * titleTravel
        let compact = WindowHeading.compactWidth
        let width = compact + (rail - 12 - leading - compact) * side
        heading.place(leading, 0, width, 36)
        railStrip.place(0, 0, heading.frame.maxX + 2, 36)
        let padding: CGFloat = narrow ? 12 : 18
        let available = max(0, area - 2 * padding)
        let homeWidth = look.hasScenery ? min(746, max(600, available * 0.76)) : 746
        let chatWidth: CGFloat = look.hasScenery ? 800 : 736
        let col = min(available, chatWidth + (homeWidth - chatWidth) * welcome).rounded()
        let finalLeft = narrow || !showSidebar ? 0 : rail
        let finalRight = showInspector ? panelSize(preferredPanelWidth, left: finalLeft) : 0
        let roomAfterSlide = w - finalLeft - finalRight
        let textArea = roomAfterSlide - (content?.settledInset(in: roomAfterSlide) ?? 0)
        let finalColumn = min(chatWidth, max(0, textArea - 2 * padding)).rounded()
        transcript.panelTarget = !state.welcome && finalColumn != col ? finalColumn : nil
        let origin = left + (area - col) / 2
        let collapsedTitle = leading + compact + 16
        let titleLeft = narrow ? padding : (collapsedTitle + (rail + padding - collapsedTitle) * side).rounded()
        let top: CGFloat = narrow ? 66 : 44
        strip.position(width: w - right, height: top, leading: titleLeft, covered: shielded)
        let head = top + (error.isHidden ? 0 : 48)
        error.place(left + 16, top, area - 32, 38)
        let notice = card.height > 0 ? card.height + 8 : 0
        let room = floor - head - notice - 20
        let reserve = completions.isHidden ? 0 : completions.minimumHeight + Completions.editorGap
        let home = WelcomeLayout(height: h, head: head, floor: floor, notice: notice, narrow: narrow,
                                 scenic: look.hasScenery, shelf: editor.attachments.height,
                                 minimumPickerBottom: top + Completions.referenceReserve)
        editor.limit = state.welcome ? home.limit : max(133, room - max(65, reserve))
        let draft = min(editor.limit, draftHeight)
        let dock = floor - 14 - draft
        let ceiling = head + (state.welcome ? 0 : notice)
        let inputY = max(ceiling + (state.welcome ? 0 : reserve), dock + (home.trayTop - dock) * welcome)
        editor.place(origin, inputY, col, draft)
        editor.alignLight(in: scenery, rail: visibleSide)
        completions.alphaValue = suggestions
        let free = max(0, editor.frame.minY - ceiling - reserve)
        let logoSpace = state.welcome ? min(84, free) : 0
        completions.position(ceiling: ceiling + logoSpace)
        let logoBottom = completions.isHidden ? home.trayTop : completions.frame.minY - WelcomeLayout.popupGap
        let logoHeight = min(home.logoHeight, max(0, logoBottom - head))
        let logoWidth = 2 * (logoHeight * 135 / 160).rounded(.down)
        cat.isHidden = welcome == 0
        cat.alphaValue = welcome
        cat.place(origin + (col - logoWidth) / 2, min(home.logoTop, logoBottom - logoHeight), logoWidth, logoHeight)
        let atTop = card.state == .locked
        let promptY = state.welcome ? editor.frame.maxY + 8 : atTop ? head :
            (completions.isHidden ? inputY : completions.frame.minY) - notice
        card.place(origin, promptY, col, card.height)
        for layer in [outbox as NSView, connectionLine] { layer.alphaValue = completions.isHidden ? 1 : 0 }
        let queueHeight = outbox.position(at: editor.frame, ceiling: head + notice + 46)
        scenery.panels = [inspector, content, card, outbox].compactMap { (view: NSView?) in
            guard let view, !view.isHidden, !view.bounds.isEmpty, view.alphaValue > 0 else { return nil }
            let radius = view === card || view === outbox ? Panel.Kind.notice.radius : GlassMetrics.railRadius
            return .init(frame: scenery.convert(view.bounds, from: view), radius: radius, opacity: view.alphaValue)
        } + completions.panes
        let progressHeight: CGFloat = connectionLine.isHidden ? 0 : 26
        connectionLine.place(origin, inputY - queueHeight - (atTop ? 0 : notice) - progressHeight - 4, col, progressHeight)
        transcript.place(origin, head + (atTop ? notice : 0), col, inputY - queueHeight - notice - head - progressHeight - 9)
        updateReadingMask()
    }

    private func updateReadingMask() {
        let area = transcript.readingRect
        scenery.readingRect = state.welcome || area.isEmpty ? .zero : scenery.convert(area, from: transcript)
    }
}
