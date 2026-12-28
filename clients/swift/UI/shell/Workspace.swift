import AppKit
import OmpClient

private final class TitleStrip: Plane {
    override var mouseDownCanMoveWindow: Bool { true }
}

private final class WorkspaceChrome: Plane {
    var suspended = false

    override func hitTest(_ point: NSPoint) -> NSView? {
        suspended ? nil : super.hitTest(point)
    }
}

final class Workspace: Plane {
    let look: DesktopAppearance
    let scenery: SceneryView
    let navigationGlass: NavigationGlassHost
    let sidebar: Sidebar
    let transcript: TranscriptView
    lazy var reading = ReadingTools(self)
    let editor: Composer
    var shortcuts: ShortcutPanel?
    lazy var completions = Completions(self)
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
    private let backdrop = WorkspaceChrome()
    private let veil = NSButton()
    private let strip = TitleStrip()
    private let sky = Wash()
    private let divider = Plane()
    private let tools: GlassHost
    private var page = "新建会话"
    private let railStrip = TitleStrip()
    private let breadcrumb = caption()
    private let theme: Action
    private let art: Action
    private let info: Action
    private let inspector: Inspector
    private var workspace: String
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
    private var navigation: [Action] { [theme, art, info] }

    init(_ look: DesktopAppearance, workspace path: URL, branch: String) {
        self.look = look
        workspace = path.lastPathComponent
        scenery = SceneryView(look)
        navigationGlass = NavigationGlassHost(look)
        sidebar = Sidebar(look, workspace: path.lastPathComponent)
        transcript = TranscriptView(look)
        editor = Composer(look, workspace: path, branch: branch)
        inspector = Inspector(look, path: path, branch: branch)
        card = DecisionCard(look)
        error = Banner(look)
        status = StatusBar(look, usage: editor.usage)
        cat = CatboyView(look)
        theme = Action(look, "切换明暗主题", icon: "moon")
        art = Action(look, "选择风景", style: .feature)
        art.image = Emblem.mountains.image
        tools = GlassHost(look, radius: 15)
        info = Action(look, "会话与服务", icon: "sidebar.right")
        super.init(frame: .zero)
        wantsLayer = true
        backdrop.passesClicks = true
        install(scenery, backdrop)
        sky.wantsLayer = true
        divider.wantsLayer = true
        strip.wantsLayer = true
        status.contextAnchor = editor.bar
        backdrop.install(sky, transcript, connectionLine, cat, editor, card, error, inspector, strip, veil, navigationGlass, sidebar, railStrip, status, completions)
        backdrop.addSubview(reading.drawer, positioned: .below, relativeTo: veil)
        reading.localText = { [weak editor] url in editor?.localText(url) }
        editor.completionSecretNames = { [weak editor] in editor?.secretNames ?? [] }
        heading.matchContainer()
        railStrip.install(heading)
        strip.install(breadcrumb, tools, info, divider, art, theme)
        veil.isBordered = false
        veil.isTransparent = true
        veil.wantsLayer = true
        veil.setAccessibilityLabel("关闭侧边栏")
        veil.target = self
        veil.action = #selector(dismissOverlay)
        draftHeight = editor.preferredHeight
        scenery.pickerAnchor = art
        scenery.onImmersiveChange = { [weak self] enabled in
            guard let self else { return }
            backdrop.suspended = enabled
            if !enabled { backdrop.isHidden = false }
            protectControls()
            animate(0.23, (\.visibility, enabled ? 0 : 1))
        }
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
        theme.perform = { [weak look] in look?.toggleTheme() }
        art.perform = { [weak self] in
            guard let self else { return }
            scenery.showPicker(from: art)
        }
        sidebar.onSettings = { [weak self] in self?.toggleInspector(appearance: true) }
        inspector.onPreview = { [weak scenery] in scenery?.toggleImmersive() }
        inspector.onClue = { [weak scenery] in scenery?.triggerEgg() }
        info.perform = { [weak self] in self?.toggleInspector() }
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
        panelWidth = inspector.showingAppearance ? 286 : 252
        welcome = state.welcome ? 1 : 0
        arrival = 1
        draftHeight = editor.preferredHeight
        visibility = backdrop.suspended ? 0 : 1
        layer?.removeAnimation(forKey: "palette")
    }

    private func protectControls() {
        let covered = backdrop.suspended || visibility < 1 || shielded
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
        if !animating { settle() }
        else if layer?.backgroundColor != look.palette.stock.cgColor && card.state?.token == nil {
            let fade = CATransition()
            fade.duration = 0.2
            fade.type = .fade
            fade.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            layer?.add(fade, forKey: "palette")
        }
        appearance = NSAppearance(named: look.isDark ? .darkAqua : .aqua)
        layer?.backgroundColor = look.palette.stock.cgColor
        let p = look.palette
        sky.isHidden = !look.hasScenery && (look.reduceTransparency ||
            NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency ||
            NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast)
        sky.gradient.startPoint = CGPoint(x: 0, y: 0)
        sky.gradient.endPoint = CGPoint(x: look.hasScenery ? 0 : 0.8, y: 1)
        sky.gradient.colors = look.hasScenery ?
            [p.stock.withAlphaComponent(0.7).cgColor, p.stock.withAlphaComponent(0).cgColor] :
            [p.prism[2].withAlphaComponent(look.isDark ? 0.065 : 0.085).cgColor,
             p.stock.withAlphaComponent(0).cgColor,
             p.prism[1].withAlphaComponent(look.isDark ? 0.065 : 0.055).cgColor]
        divider.layer?.backgroundColor = p.secondary.withAlphaComponent(0.28).cgColor
        strip.layer?.shadowColor = p.chrome.cgColor
        strip.layer?.shadowOffset = .init(width: 0, height: 1)
        strip.layer?.shadowRadius = 2
        strip.layer?.shadowOpacity = look.hasScenery ? 0.85 : 0
        heading.rootView = titleControls()
        tools.rootView = GlassSurface(look, radius: 15)
        updateTitle()
        theme.image = symbol(look.isDark ? "sun.max" : "moon", 13)
        for link in navigation { link.needsDisplay = true }
        navigationGlass.apply(look)
        sidebar.apply()
        transcript.apply()
        editor.apply()
        status.apply()
        connectionLine.title.textColor = p.ink
        inspector.apply()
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
        if switched || value.approval != nil || value.review != nil { reading.close(focus: false) }
        if switched {
            resumeInput = nil
            pendingArrival = !value.welcome && !value.waitingForReceipt
            if !pendingArrival { animate(0, (\.arrival, 1)) }
            card.update(nil)
            layer?.removeAnimation(forKey: "palette")
        }
        state = value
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
        inspector.update(value)
        status.update(value.service, connected: value.connected)
        needsLayout = true
    }

    func list(_ runs: [Run], titles: [String: String]) {
        sidebar.update(runs, current: state.selected, names: titles)
        page = state.selected.map { titles[$0] ?? "会话 · " + String($0.prefix(8)) } ?? "新建会话"
        updateTitle()
        window?.title = "catboy · " + page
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

    private func updateTitle() {
        let p = look.palette
        let text = NSMutableAttributedString(string: workspace, attributes: [.font: look.font(13), .foregroundColor: p.secondary])
        text.append(NSAttributedString(string: "   /   ", attributes: [.font: look.font(13), .foregroundColor: p.faint]))
        text.append(NSAttributedString(string: page, attributes: [.font: look.font(13, weight: .medium), .foregroundColor: p.ink]))
        breadcrumb.attributedStringValue = text
        breadcrumb.lineBreakMode = .byTruncatingMiddle
        breadcrumb.toolTip = text.string
    }

    private func revealPanels() {
        info.style = showInspector && !inspector.showingAppearance ? .picked : .plain
        sidebar.settingsSelected = showInspector && inspector.showingAppearance
        protectControls()
        if heading.rootView.expanded != showSidebar { heading.rootView = titleControls() }
        animate(GlassMotion.panelDuration, (\.side, showSidebar ? 1 : 0), (\.drawer, showInspector ? 1 : 0),
                (\.panelWidth, inspector.showingAppearance ? 286 : 252))
    }

    func toggleInspector(appearance: Bool = false) {
        reading.close()
        let switching = inspector.showingAppearance != appearance
        if drawer == 0 { animate(0, (\.panelWidth, appearance ? 286 : 252)) }
        showInspector = !showInspector || switching
        if switching { inspector.showingAppearance = appearance }
        if narrow { overlay = false }
        revealPanels()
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
        if let shortcuts { return shortcuts.handle(event) }
        if reading.search != nil { return reading.handle(event) }
        if event.keyCode == 53 && status.usage.isPresented { status.closeUsage(); return true }
        if backdrop.suspended { return scenery.handleKey(event) }
        if shielded {
            if event.keyCode == 53 { dismissOverlay(); return true }
            if window?.firstResponder === editor.input && [36, 76].contains(event.keyCode) { return true }
        }
        if !shielded, card.state?.token == nil, state.review == nil {
            if reading.handle(event) { return true }
            if completions.handle(event) || handleEditing(event) { return true }
        }
        if event.keyCode == 53 && showInspector && (inspector.showingAppearance || !state.interruptible) {
            inspector.onClose?()
            return true
        }
        if !card.covered && card.key(event) { return true }
        let flags = event.modifierFlags.intersection([.control, .command, .shift, .option])
        if flags == .control || flags == .command {
            switch event.charactersIgnoringModifiers?.lowercased() {
            case "b": toggleSidebar()
            case "t": transcript.toggleThinking()
            default: return false
            }
            return true
        }
        if event.keyCode == 53 {
            if !error.isHidden { error.present(nil); return true }
            if state.interruptible { editor.onCancel?(); return true }
            if window?.firstResponder === editor.input { window?.makeFirstResponder(nil); return true }
        }
        guard !shielded && card.state?.token == nil && state.review == nil else { return false }
        if let focus = window?.firstResponder as? NSView, !focus.isHiddenOrHasHiddenAncestor,
           focus is NSControl || focus.isDescendant(of: heading) || focus.isDescendant(of: sidebar) ||
            focus.isDescendant(of: inspector) || focus.isDescendant(of: editor) { return false }
        return scenery.handleKey(event)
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
        let panel = min(panelWidth, max(0, w - left - 416))
        let inset = (panel * drawer).rounded()
        let floor = h - GlassMetrics.footer
        let right = inset + reading.layout(available: w - left - inset, left: left, bottom: floor)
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
        var x = w - right - 15
        for button in [theme, art, info] {
            if button === info {
                x -= 14
                divider.place(x + 6, 11, 1, 15)
            }
            x -= 33
            button.place(x, 3, 30, 30)
        }
        tools.place(x - 4, 3, w - right - x - 11, 30)
        let padding: CGFloat = narrow ? 12 : 18
        let available = max(0, area - 2 * padding)
        let homeWidth = look.hasScenery ? min(746, max(600, available * 0.76)) : 746
        let chatWidth: CGFloat = look.hasScenery ? 800 : 736
        let col = min(available, chatWidth + (homeWidth - chatWidth) * welcome).rounded()
        let origin = left + (area - col) / 2
        let collapsedTitle = leading + compact + 16
        let titleLeft = narrow ? padding : (collapsedTitle + (rail + padding - collapsedTitle) * side).rounded()
        let extraRow: CGFloat = narrow ? 22 : 0
        let top = 44 + extraRow
        strip.place(0, 0, w - right, top)
        breadcrumb.isHidden = shielded
        breadcrumb.place(titleLeft, narrow ? 39 : 9, x - titleLeft - 14, 21)
        let head = top + (error.isHidden ? 0 : 48)
        error.place(left + 16, top, area - 32, 38)
        let notice = card.height > 0 ? card.height + 8 : 0
        let room = floor - head - notice - 20
        editor.limit = max(133, room - (state.welcome ? 100 : 65))
        let draft = min(editor.limit, draftHeight)
        let gap: CGFloat = h <= 570 ? 8 : 14
        let tray = draft + (1 - welcome) * editor.welcomeInset
        let logoHeight = max(0, min(h <= 570 ? 120 : narrow ? 134 : 160, room - tray - gap))
        let logoWidth = (logoHeight * 270 / 160).rounded(.down)
        let lift = look.hasScenery ? min(0.13 * h, max(0, 0.32 * h - 152)) : min(136, 0.15 * h) + 6
        let block = tray + gap + logoHeight + notice
        let logoTop = max(head + 2, (floor + head - extraRow - block - lift) / 2)
        cat.isHidden = welcome == 0
        cat.alphaValue = welcome
        cat.place(origin + (col - logoWidth) / 2, logoTop, logoWidth, logoHeight)
        let dock = floor - 14
        let centered = logoTop + logoHeight + gap + tray
        let inputY = dock + (completions.isHidden ? (centered - dock) * welcome : 0) - draft
        editor.place(origin, inputY, col, draft)
        completions.position()
        let atTop = card.state == .locked
        let promptY = state.welcome ? editor.frame.maxY + 8 : atTop ? head : inputY - notice
        card.place(origin, promptY, col, card.height)
        let progressHeight: CGFloat = connectionLine.isHidden ? 0 : 26
        connectionLine.place(origin, inputY - (atTop ? 0 : notice) - progressHeight - 4, col, progressHeight)
        transcript.place(left, head + (atTop ? notice : 0), area, inputY - notice - head - progressHeight - 9)
        scenery.readingRect = state.welcome ? .zero : scenery.convert(transcript.readingRect, from: transcript)
    }
}
