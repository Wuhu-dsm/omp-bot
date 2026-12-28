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

    init() {
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = 8
        dot.wantsLayer = true
        dot.layer?.cornerRadius = 3
        activity.alignment = .right
        install(title, dot, activity)
    }

    required init?(coder: NSCoder) { nil }

    func configure(_ theme: DesktopAppearance, title name: String, run: Run, selected: Bool) {
        let p = theme.palette
        title.font = theme.font(13)
        title.textColor = selected ? p.ink : p.secondary
        title.stringValue = name
        dot.isHidden = !selected
        dot.layer?.backgroundColor = p.accent.cgColor
        layer?.backgroundColor = (selected ? p.picked : .clear).cgColor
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
        dot.place(10, 14, 6, 6)
        title.place(24, 7, bounds.width - 36 - width, 19)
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
    private let thumbnails = NSStackView()
    var onSelect: ((String) -> Void)?
    var onTitle: ((String) -> Void)?

    init(_ theme: DesktopAppearance, workspace: String) {
        self.theme = theme
        surface = Panel(theme, radius: 0, sidebar: true)
        create = Action(theme, "新建会话", icon: "plus", text: "新建会话", style: .subtle)
        windowButton = Action(theme, "打开另一个窗口", icon: "macwindow.badge.plus", text: "另一个窗口")
        gallery = Action(theme, "全部风景", icon: "mountain.2", text: "全部风景   11")
        settings = Action(theme, "外观设置", icon: "gearshape", text: "外观设置")
        motion = Action(theme, "暂停动效", icon: "pause")
        super.init(frame: .zero)
        project.set(workspace, symbol: "folder")
        install(surface, create, group, project, heading, list, empty, scene, game, motion, thumbnails,
                windowButton, gallery, settings)
        for button in [create, windowButton, settings, gallery] { button.leading = true }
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
        thumbnails.orientation = .horizontal
        thumbnails.spacing = 7
        thumbnails.distribution = .fillEqually
        for art in theme.scenes.prefix(4) {
            let item = NSButton(image: art.preview, target: self, action: #selector(choose(_:)))
            item.identifier = .init(art.id)
            item.toolTip = art.label
            item.setAccessibilityLabel(art.label)
            item.isBordered = false
            item.imageScaling = .scaleAxesIndependently
            item.wantsLayer = true
            item.layer?.cornerRadius = 7
            item.layer?.masksToBounds = true
            thumbnails.addArrangedSubview(item)
        }
        motion.perform = { [weak theme] in theme?.toggleMotion() }
        apply()
    }

    required init?(coder: NSCoder) { nil }

    @objc private func choose(_ sender: NSButton) { theme.select(sender.identifier?.rawValue) }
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
        scene.font = theme.font(15, weight: .medium)
        scene.textColor = p.ink
        scene.stringValue = theme.currentScene?.label ?? ""
        game.stringValue = theme.currentScene?.game ?? ""
        motion.image = symbol(theme.motion ? "pause" : "play")
        motion.identify(theme.motion ? "暂停动效" : "开启动效")
        for v in [scene, game, thumbnails, motion] { v.isHidden = !theme.hasScenery }
        for item in thumbnails.arrangedSubviews {
            item.layer?.borderWidth = item.identifier?.rawValue == theme.sceneID ? 2 : 0
            item.layer?.borderColor = p.accent.cgColor
        }
        for item in [motion, windowButton, gallery, settings, create] { item.needsDisplay = true }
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
        create.place(12, 51, w - 24, 36)
        group.place(20, 107, w - 32, 20)
        project.place(19, 129, w - 35, 28)
        heading.place(20, 170, w - 35, 20)
        empty.place(22, 202, w - 42, 20)
        let expanded = theme.hasScenery && h > 535
        list.place(10, 196, w - 20, h - 310 - (expanded ? 93 : 0))
        column.width = max(0, list.contentSize.width)
        for v in [scene, game, thumbnails, motion] { v.isHidden = !expanded }
        scene.place(20, h - 202, w - 70, 24)
        game.place(20, h - 179, w - 48, 18)
        motion.place(w - 49, h - 196, 30, 30)
        thumbnails.place(19, h - 152, w - 38, 34)
        windowButton.place(11, h - 109, w - 22, 32)
        gallery.place(11, h - 75, w - 22, 32)
        settings.place(11, h - 41, w - 22, 32)
    }
}
