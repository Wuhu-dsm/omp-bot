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
    let settings: Action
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
        settings = Action(theme, "外观设置", icon: "gearshape", text: "外观设置")
        super.init(frame: .zero)
        project.set(workspace, symbol: "folder")
        install(surface, create, group, project, heading, list, empty, settings)
        create.font = theme.font(13, weight: .medium)
        create.radius = 10
        create.leading = true
        settings.leading = true
        settings.chevron = true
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
        for label in [group, heading, empty] {
            label.textColor = p.muted
            label.font = theme.font(12)
        }
        for item in [windowButton, settings, create] { item.needsDisplay = true }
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
        settings.place(14, h - 44, w - 28, 34)
        list.place(14, 202, w - 28, settings.frame.minY - 202 - 8)
        column.width = max(0, list.contentSize.width)
    }
}
