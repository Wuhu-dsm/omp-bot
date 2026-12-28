import AppKit
import OmpClient

struct WorkspaceState {
    var selected: String?
    var connected = false
    var loading = false
    var service: ServiceInfo?
    var active: Run?
    var rights = Access.observe
    var canSend = false
    var approval: Card?
    var review: Card?
    var focused = false
    var canApprove = false
    var waitingForReceipt = false

    var welcome: Bool { selected == nil }
    var editable: Bool { welcome || (rights == .edit && active?.state != .uncertain) }
    var interruptible: Bool { connected && rights == .edit && active?.state.inFlight == true && approval == nil }

    func card(expanded: Bool) -> Card? {
        guard connected, !loading, let service else { return nil }
        if !welcome {
            if rights == .locked { return .locked }
            if rights == .observe { return .observer(false) }
            if let approval { return approval }
            if let run = active, run.state == .uncertain { return review ?? .unknown(run.id) }
        }
        return service.configured ? nil : .setup(expanded)
    }

    var placeholder: String {
        if loading { return "正在读取会话…" }
        if !connected { return "连接恢复后可以发送" }
        if !welcome && rights != .edit { return "只读会话不可输入…" }
        if active?.state == .uncertain { return "请先核对上次执行结果" }
        if waitingForReceipt { return "正在核对发送回执…" }
        if service?.stopping == true { return "服务正在停止…" }
        return welcome ? "输入你的问题…" : "输入后续问题…"
    }
}

private final class TitleStrip: Plane {
    override var mouseDownCanMoveWindow: Bool { true }
}

final class Workspace: Plane {
    let look: DesktopAppearance
    let scenery: SceneryView
    let sidebar: Sidebar
    let transcript: TranscriptView
    let editor: Composer
    let card: DecisionCard
    let error: Banner
    let status: StatusBar
    let cat: CatboyView
    let home: Action
    let collapse: Action
    private let backdrop = Plane()
    private let strip = TitleStrip()
    private let breadcrumb = caption()
    private let theme: Action
    private let art: Action
    private let egg: Action
    private let fullscreen: Action
    private let info: Action
    private let inspector: Inspector
    private var workspace: String
    private(set) var state = WorkspaceState()
    private var wantsSidebar = true
    private var overlay = false
    private var expanded = true
    private var resumeInput = false
    private var narrow: Bool { bounds.width < 840 }
    private var showSidebar: Bool { narrow ? overlay : wantsSidebar }
    private var sidebarWidth: CGFloat { showSidebar && !narrow ? 252 : 0 }
    private var showInspector = false
    private var inspectorWidth: CGFloat {
        showInspector ? min(252, max(0, bounds.width - sidebarWidth - 416)) : 0
    }
    var onChoice: ((Choice) -> Void)?
    var onHome: (() -> Void)?
    var onStop: (() -> Void)?
    var onRetry: (() -> Void)?
    var onForget: (() -> Void)?
    private var navigation: [Action] { [collapse, home, theme, art, egg, fullscreen, info] }

    init(_ look: DesktopAppearance, workspace path: URL, branch: String) {
        self.look = look
        workspace = path.lastPathComponent
        scenery = SceneryView(look)
        sidebar = Sidebar(look, workspace: path.lastPathComponent)
        transcript = TranscriptView(look)
        editor = Composer(look, workspace: path, branch: branch)
        inspector = Inspector(look, path: path, branch: branch)
        card = DecisionCard(look)
        error = Banner(look)
        status = StatusBar(look)
        cat = CatboyView(look)
        home = Action(look, "返回欢迎页")
        home.image = look.homeIcon
        collapse = Action(look, "收起侧边栏", icon: "sidebar.left")
        theme = Action(look, "切换明暗主题", icon: "moon")
        art = Action(look, "选择风景", icon: "mountain.2")
        egg = Action(look, "触发彩蛋", icon: "sparkles")
        fullscreen = Action(look, "纯风景", icon: "arrow.up.left.and.arrow.down.right")
        info = Action(look, "会话与服务", icon: "sidebar.right")
        super.init(frame: .zero)
        wantsLayer = true
        backdrop.passesClicks = true
        install(scenery, backdrop)
        backdrop.install(transcript, cat, editor, card, error, inspector, sidebar, strip, status)
        strip.install(home, collapse, breadcrumb, egg, fullscreen, info, art, theme)
        scenery.pickerAnchor = art
        scenery.onImmersiveChange = { [weak self] enabled in
            guard let self else { return }
            if enabled {
                resumeInput = window?.firstResponder === editor.input
                window?.makeFirstResponder(nil)
            }
            backdrop.isHidden = enabled
            if !enabled && resumeInput { window?.makeFirstResponder(editor.input) }
            card.covered = enabled || (narrow && overlay)
        }
        transcript.onBackdrop = { [weak self] point in
            guard let self else { return }
            scenery.click(at: scenery.convert(point, from: transcript))
        }
        cat.onTripleClick = { [weak scenery] in scenery?.triggerEgg() }
        editor.onHeight = { [weak self] in self?.needsLayout = true }
        error.onLayout = { [weak self] in self?.needsLayout = true }
        card.onLayout = { [weak self] in self?.needsLayout = true }
        card.onChoice = { [weak self] action in
            guard let self else { return }
            if case .setup(let value) = action {
                expanded = value
                update(state)
            } else { onChoice?(action) }
        }
        sidebar.create.perform = { [weak self] in self?.onHome?() }
        home.perform = sidebar.create.perform
        collapse.perform = { [weak self] in self?.toggleSidebar() }
        theme.perform = { [weak look] in look?.toggleTheme() }
        art.perform = { [weak self] in
            guard let self else { return }
            scenery.showPicker(from: art)
        }
        sidebar.gallery.perform = art.perform
        egg.perform = { [weak scenery] in scenery?.triggerEgg() }
        fullscreen.perform = { [weak scenery] in scenery?.toggleImmersive() }
        sidebar.settings.perform = { [weak self] in self?.settings() }
        info.perform = { [weak self] in self?.toggleInspector() }
        inspector.close.perform = info.perform
        inspector.stop.perform = { [weak self] in self?.onStop?() }
        inspector.retry.perform = { [weak self] in self?.onRetry?() }
        inspector.forget.perform = { [weak self] in self?.onForget?() }
        look.onChange = { [weak self] in self?.apply() }
        apply()
        update(state)
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        appearance = NSAppearance(named: look.isDark ? .darkAqua : .aqua)
        layer?.backgroundColor = look.palette.stock.cgColor
        breadcrumb.textColor = look.palette.secondary
        breadcrumb.font = look.font(13)
        theme.image = symbol(look.isDark ? "sun.max" : "moon")
        for link in navigation { link.needsDisplay = true }
        egg.isHidden = !look.hasScenery
        egg.identify(look.currentScene?.spell ?? "触发彩蛋")
        fullscreen.isHidden = !look.hasScenery
        sidebar.apply()
        transcript.apply()
        editor.apply()
        status.apply()
        inspector.apply()
        error.apply()
        card.apply()
        needsLayout = true
    }

    func update(_ value: WorkspaceState) {
        if value.selected != state.selected { card.update(nil) }
        state = value
        cat.isHidden = !value.welcome
        transcript.isHidden = value.welcome
        let request = value.card(expanded: expanded)
        if request?.token != nil { scenery.revealWorkspace() }
        card.update(request, canApprove: value.canApprove)
        editor.update(welcome: value.welcome, editable: value.editable,
                      ready: value.canSend && !value.waitingForReceipt, active: value.interruptible,
                      stopping: value.active?.state == .cancelling,
                      model: value.connected ? value.service?.model : "未连接",
                      placeholder: value.placeholder)
        inspector.update(value)
        status.update(value.service, connected: value.connected)
        needsLayout = true
    }

    func list(_ runs: [Run], titles: [String: String]) {
        sidebar.update(runs, current: state.selected, names: titles)
        let name = state.selected.map { titles[$0] ?? "会话 · " + String($0.prefix(8)) } ?? "新建会话"
        breadcrumb.stringValue = workspace + "   /   " + name
        window?.title = "omp-bot · " + name
    }

    func toggleInspector() {
        showInspector.toggle()
        if narrow { overlay = false }
        info.style = showInspector ? .picked : .plain
        needsLayout = true
    }

    func dismissOverlay() {
        if overlay { overlay = false; needsLayout = true }
    }

    func toggleSidebar() {
        if narrow { overlay.toggle() } else { wantsSidebar.toggle() }
        if !look.motion || window?.isVisible != true || NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            needsLayout = true
            return
        }
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.18
            context.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            context.allowsImplicitAnimation = true
            needsLayout = true
            layoutSubtreeIfNeeded()
        }
    }

    private func settings() {
        let menu = NSMenu()
        let items: [(String, Bool, Selector)] = [
            ("深色外观", look.isDark, #selector(toggleTheme)),
            ("显示风景", look.hasScenery, #selector(toggleScene)),
            ("开启动效", look.motion, #selector(toggleMotion)),
            ("减少透明度", look.reduceTransparency, #selector(toggleGlass))
        ]
        for (name, enabled, action) in items {
            let item = menu.addItem(withTitle: name, action: action, keyEquivalent: "")
            item.target = self
            item.state = enabled ? .on : .off
        }
        menu.popUp(positioning: nil, at: .init(x: 6, y: 0), in: sidebar.settings)
    }

    @objc private func toggleTheme() { look.toggleTheme() }
    @objc private func toggleScene() { look.hasScenery ? look.select(nil) : look.restoreScene() }
    @objc private func toggleMotion() { look.toggleMotion() }
    @objc private func toggleGlass() { look.toggleTransparency() }

    func handle(_ event: NSEvent) -> Bool {
        guard event.type == .keyDown, !editor.input.hasMarkedText(), window?.attachedSheet == nil else { return false }
        if backdrop.isHidden { return scenery.handleKey(event) }
        if narrow && overlay && event.keyCode == 53 { dismissOverlay(); return true }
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
        guard card.state?.token == nil && state.review == nil else { return false }
        return scenery.handleKey(event)
    }

    override func layout() {
        super.layout()
        let w = bounds.width, h = bounds.height
        let left = sidebarWidth, right = inspectorWidth
        let area = w - left - right
        let floor = h - 30, top: CGFloat = 46
        backdrop.frame = bounds
        scenery.frame = bounds
        scenery.workspaceRight = right > 0 ? w - right : nil
        card.covered = backdrop.isHidden || (narrow && overlay)
        sidebar.place(showSidebar ? 0 : -252, 0, 252, floor)
        strip.place(0, 0, w, top)
        status.place(0, floor, w, 30)
        inspector.isHidden = !showInspector
        inspector.place(w - right, 0, right, floor)
        home.place(80, 9, 28, 28)
        collapse.place(showSidebar ? 209 : 112, 9, 28, 28)
        collapse.identify(showSidebar ? "收起侧边栏" : "展开侧边栏")
        let titleLeft = showSidebar ? 268.0 : 154.0
        let buttons = [theme, art, info, fullscreen, egg].filter { !$0.isHidden }
        var x = w - 10
        for button in buttons {
            x -= 30
            button.place(x, 9, 28, 28)
        }
        breadcrumb.place(titleLeft, 14, x - titleLeft - 14, 21)
        let margin: CGFloat = min(40, max(16, (area - 736) / 2))
        let col = min(736, area - 2 * margin)
        let origin = left + (area - col) / 2
        let head = top + (error.isHidden ? 0 : 48)
        error.place(left + 16, top, area - 32, 38)
        let notice = card.height > 0 ? card.height + 8 : 0
        let room = floor - head - notice - 20
        editor.limit = min(302, max(122, room - (state.welcome ? 100 : 65)))
        let draft = min(editor.limit, editor.preferredHeight)
        let logoHeight = max(0, min(160, room - draft - 14))
        let block = draft + 14 + logoHeight + notice
        let logoTop = head + max(2, (floor - head - block) * 0.39)
        cat.place(origin + (col - 270) / 2, logoTop, 270, logoHeight)
        let inputY = state.welcome ? cat.frame.maxY + 14 : floor - 14 - draft
        editor.place(origin, inputY, col, draft)
        let atTop = card.state == .locked
        let promptY = state.welcome ? editor.frame.maxY + 8 : atTop ? head : inputY - notice
        card.place(origin, promptY, col, card.height)
        transcript.place(left, head + (atTop ? notice : 0), area, inputY - notice - head - 9)
        scenery.readingRect = state.welcome ? .zero : scenery.convert(transcript.readingRect, from: transcript)
    }
}
