import AppKit
import OmpClient

extension RunState {
    var label: String {
        switch self {
        case .queued: "排队中"
        case .preparing: "准备中"
        case .running: "生成中"
        case .waiting: "待审批"
        case .cancelling: "正在中断"
        case .completed: "已完成"
        case .failed: "失败"
        case .cancelled: "已中断"
        case .uncertain: "待核对"
        case .resolved: "已处理"
        }
    }
}

private final class ConversationCell: NSTableCellView {
    private let title = caption()
    private let activity = caption()
    private let dot = Plane()
    private let speech = NSImageView()
    private var selected = false
    private var hover = NSColor.clear

    init() {
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = 8
        dot.wantsLayer = true
        dot.layer?.cornerRadius = 3
        activity.alignment = .right
        install(title, dot, speech, activity)
        speech.image = symbol("bubble.left", 12)
        addTrackingArea(.init(rect: .zero, options: [.inVisibleRect, .activeInKeyWindow, .mouseEnteredAndExited],
                              owner: self))
    }

    required init?(coder: NSCoder) { nil }

    override func resetCursorRects() { addCursorRect(visibleRect, cursor: .pointingHand) }
    override func mouseEntered(with event: NSEvent) {
        if !selected { layer?.backgroundColor = hover.cgColor }
    }
    override func mouseExited(with event: NSEvent) {
        if !selected { layer?.backgroundColor = nil }
    }

    func configure(_ theme: DesktopAppearance, title name: String, run: Run, selected: Bool) {
        let p = theme.palette
        self.selected = selected
        hover = p.hover
        speech.isHidden = selected
        speech.contentTintColor = p.secondary
        title.font = theme.font(13, weight: selected ? .medium : .regular)
        title.textColor = selected ? p.ink : p.secondary
        title.stringValue = name
        dot.isHidden = !selected
        dot.layer?.backgroundColor = p.accent.cgColor
        layer?.backgroundColor = (selected ? p.picked : .clear).cgColor
        layer?.borderColor = p.border.cgColor
        layer?.borderWidth = selected ? 1 : 0
        activity.font = theme.font(11, weight: .medium)
        switch run.state {
        case .waiting, .uncertain: activity.textColor = p.warning
        case .failed: activity.textColor = p.error
        case .running: activity.textColor = p.accent
        default: activity.textColor = p.muted
        }
        activity.stringValue = run.state == .completed ? "" : run.state.label
        toolTip = name + " · " + run.state.label
        setAccessibilityLabel(toolTip)
        needsLayout = true
    }

    override func layout() {
        super.layout()
        let width: CGFloat = activity.stringValue.isEmpty ? 0 : 56
        speech.place(8, 8, 16, 17)
        dot.place(13, 14, 6, 6)
        title.place(33, 7, bounds.width - 44 - width, 19)
        activity.place(bounds.width - width - 10, 7, width, 19)
    }
}

final class Sidebar: Plane, NSTableViewDataSource, NSTableViewDelegate {
    private let theme: DesktopAppearance
    private let surface: Panel
    private let project = ActionLabel()
    private let group = caption("项目")
    private let heading = caption("会话")
    private let list = NSScrollView()
    private let table = NSTableView()
    private let column = NSTableColumn(identifier: .init("sessions"))
    private let empty = caption("暂无会话")
    private var runs: [Run] = []
    private var selected: String?
    private var titles = [String: String]()
    let create: Action
    let windowButton: Action
    let gallery: Action
    let settings: Action
    let motion: Action
    let scene = caption()
    let game = caption()
    let immersive: Action
    private let sigil = NSImageView()
    private var thumbnails = [ScenicButton]()
    var floating: Bool {
        get { surface.floating }
        set { surface.floating = newValue }
    }
    var onSelect: ((String) -> Void)?
    var onTitle: ((String) -> Void)?

    init(_ theme: DesktopAppearance, workspace: String) {
        self.theme = theme
        surface = Panel(theme, .left)
        create = Action(theme, "新建会话", icon: "plus", text: "新建会话", style: .subtle)
        windowButton = Action(theme, "打开另一个窗口", icon: "macwindow.badge.plus")
        gallery = Action(theme, "全部风景", text: "全部风景   \(theme.scenes.count)")
        gallery.image = emblem("mountains", size: 16)
        immersive = Action(theme, "纯风景", icon: "arrow.up.left.and.arrow.down.right")
        settings = Action(theme, "外观设置", icon: "gearshape", text: "外观设置")
        motion = Action(theme, "暂停动效", icon: "pause")
        super.init(frame: .zero)
        project.set(workspace, symbol: "folder")
        install(surface, create, group, project, heading, list, empty, scene, game, sigil, motion, immersive,
                gallery, settings)
        create.font = theme.font(13, weight: .medium)
        create.radius = 10
        create.leading = true
        for button in [settings, gallery] {
            button.leading = true
            button.chevron = true
        }
        table.headerView = nil
        table.backgroundColor = .clear
        table.selectionHighlightStyle = .none
        table.intercellSpacing = .zero
        table.rowHeight = 34
        table.addTableColumn(column)
        table.dataSource = self
        table.delegate = self
        table.target = self
        table.action = #selector(open)
        table.style = .plain
        table.setAccessibilityLabel("会话列表")
        list.documentView = table
        list.drawsBackground = false
        list.scrollerStyle = .overlay
        list.hasVerticalScroller = true
        list.autohidesScrollers = true
        for art in theme.scenes.prefix(4) {
            let item = ScenicButton(theme, art.label)
            item.scene = art
            item.perform = { [weak theme] in theme?.select(art.id) }
            thumbnails.append(item)
            addSubview(item)
        }
        motion.perform = { [weak theme] in theme?.toggleMotion() }
        apply()
    }

    required init?(coder: NSCoder) { nil }

    @objc private func open() {
        let index = table.clickedRow < 0 ? table.selectedRow : table.clickedRow
        if runs.indices.contains(index) { onSelect?(runs[index].conversation) }
    }

    func apply() {
        let p = theme.palette
        surface.apply()
        project.apply(theme)
        for label in [group, heading, empty, game] {
            label.textColor = p.muted
            label.font = theme.font(label === game ? 11 : 12)
        }
        let font = theme.font(17, weight: .semibold)
        scene.font = theme.sceneID == "commonwealth" ? font : NSFont(name: "STSongti-SC-Bold", size: 18) ?? font
        sigil.image = emblem(theme.sceneID ?? "")
        sigil.contentTintColor = p.accent
        scene.textColor = p.ink
        scene.attributedStringValue = NSAttributedString(string: theme.currentScene?.label ?? "",
            attributes: [.font: scene.font ?? font, .foregroundColor: p.ink, .kern: 1.0])
        game.stringValue = theme.currentScene?.game ?? ""
        motion.image = symbol(theme.motion ? "pause.fill" : "play.fill", 10)
        motion.identify(theme.motion ? "暂停动效" : "开启动效")
        for item in thumbnails {
            item.setAccessibilityValue(item.scene?.id == theme.sceneID ? "已选择" : "未选择")
            item.needsDisplay = true
        }
        for item in [motion, immersive, windowButton, gallery, settings, create] { item.needsDisplay = true }
        table.reloadData()
        needsLayout = true
    }

    func update(_ list: [Run], current: String?, names: [String: String]) {
        guard list != runs || current != selected || names != titles else { return }
        runs = list
        selected = current
        titles = names
        empty.isHidden = !list.isEmpty
        table.reloadData()
    }

    func numberOfRows(in tableView: NSTableView) -> Int { runs.count }
    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        let id = NSUserInterfaceItemIdentifier("item")
        let cell = table.makeView(withIdentifier: id, owner: self) as? ConversationCell ?? ConversationCell()
        cell.identifier = id
        let run = runs[row]
        let key = run.conversation
        cell.configure(theme, title: titles[key] ?? "会话 · " + String(key.prefix(8)),
                       run: run, selected: key == selected)
        if titles[key] == nil { onTitle?(key) }
        return cell
    }

    override func layout() {
        super.layout()
        let w = bounds.width, h = bounds.height
        surface.frame = bounds
        create.place(14, 51, w - 28, 37)
        group.place(20, 111, w - 32, 20)
        project.place(22, 136, w - 42, 28)
        heading.place(20, 176, w - 35, 20)
        empty.place(22, 207, w - 42, 20)
        let expanded = theme.hasScenery && h > 525
        let tile = ((w - 58) / 4).rounded(.down)
        let bottom = h - 90 - (tile / 1.34).rounded()
        list.place(14, 202, w - 28, (expanded ? bottom - 66 : h - 90) - 202)
        column.width = max(0, list.contentSize.width)
        for v in [scene, game, motion, sigil, immersive] { v.isHidden = !expanded }
        let center = bottom - 36
        sigil.place(18, center - 14, 28, 28)
        scene.place(54, center - (game.stringValue.isEmpty ? 12 : 20), w - 128, 25)
        game.place(54, center + 4, w - 129, 18)
        motion.place(w - 74, center - 15, 30, 30)
        immersive.place(w - 44, center - 15, 30, 30)
        for (i, item) in thumbnails.enumerated() {
            item.isHidden = !expanded
            item.place(14 + CGFloat(i) * (w - 34 + 8) / 4, bottom - 3, tile + 6, h - bottom - 84)
        }
        gallery.place(14, h - 78, w - 28, 34)
        settings.place(14, h - 44, w - 28, 34)
    }
}
