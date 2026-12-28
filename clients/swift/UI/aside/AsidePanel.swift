import AppKit
import OmpClient

final class AsidePanel: Plane {
    let home, back, new, toggle: Action
    private let header = caption("侧问概览")
    private let blank = caption("还没有侧问")
    private let index = Plane()
    private let scroll = NSScrollView()
    private let rows = Plane()
    private let pane: Panel
    private let look: DesktopAppearance
    private let path: URL
    private var visible: AsideDetail?
    private var last: AsideDetail?
    private var writable = false
    private var drafts = [String: [AsideDetail]]()
    private(set) var topics: [AsideDetail] = []
    var onOpen: ((AsideDetail) -> Void)?
    var onPresent: (() -> Void)?
    var onChange: (() -> Void)?
    var onHome: (() -> Void)?

    init(_ theme: DesktopAppearance, path: URL) {
        self.path = path
        look = theme
        pane = Panel(theme, .right)
        home = Action(theme, "查看主会话", icon: "chevron.left", text: "主会话")
        back = Action(theme, "返回侧问", icon: "arrow.uturn.forward", text: "返回侧问")
        new = Action(theme, "新建侧问", icon: "plus", text: "新建侧问", style: .subtle)
        toggle = Action(theme, "侧问概览", icon: "bubble.left.and.bubble.right")
        super.init(frame: .zero)
        isHidden = true
        install(pane)
        pane.install(index)
        index.install(header, home, back, new, scroll, blank)
        scroll.drawsBackground = false
        scroll.documentView = rows
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        home.perform = { [weak self] in self?.close() }
        back.perform = { [weak self] in if let topic = self?.last { self?.show(topic) } }
        new.perform = { [weak self] in _ = self?.create() }
        toggle.perform = { [weak self] in self?.overview() }
        apply()
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        pane.apply()
        header.font = look.font(16, weight: .semibold)
        header.textColor = look.palette.ink
        blank.textColor = look.palette.secondary
        topics.forEach { $0.apply() }
    }

    func update(_ state: WorkspaceState) {
        toggle.isEnabled = state.connected && state.review == nil && state.approval == nil
        writable = state.editable && toggle.isEnabled
        new.isHidden = !writable
        visible?.writable = writable
    }

    func select(_ parent: String, history: [AsideRecord]) {
        for topic in topics {
            topic.removeFromSuperview()
            topic.session.disconnect()
        }
        if let previous = topics.first?.parent { drafts[previous] = topics }
        topics = drafts.removeValue(forKey: parent) ?? []
        last = nil
        visible = nil
        parentID = parent
        for topic in topics { installTopic(topic) }
        merge(parent, history: history)
    }

    func merge(_ parent: String, history: [AsideRecord]) {
        for item in history where item.conversation == parent {
            if let old = topics.first(where: { $0.id == item.id }) {
                old.restore(item)
            } else {
                let topic = AsideDetail(look, workspace: path, id: item.id, parent: parent)
                topic.restore(item)
                topics.append(topic)
                installTopic(topic)
            }
        }
        if !isHidden && visible == nil { overview() }
    }

    private var parentID = ""
    private func installTopic(_ topic: AsideDetail) {
        topic.isHidden = true
        topic.overview.perform = { [weak self] in self?.overview() }
        topic.close.perform = { [weak self] in self?.close() }
        pane.addSubview(topic)
    }

    @discardableResult
    func create(_ id: String = "side-" + UUID().uuidString) -> AsideDetail {
        let topic = AsideDetail(look, workspace: path, id: id, parent: parentID)
        topics.insert(topic, at: 0)
        installTopic(topic)
        show(topic)
        return topic
    }

    private func present(_ topic: AsideDetail?) {
        onPresent?()
        visible?.isHidden = true
        visible?.cancelTransfer()
        visible = topic
        index.isHidden = topic != nil
        toggle.style = .picked
        isHidden = false
        needsLayout = true
        onChange?()
    }

    func show(_ topic: AsideDetail) {
        present(topic)
        last = topic
        topic.prepare()
        topic.writable = writable
        topic.isHidden = false
        onOpen?(topic)
        window?.makeFirstResponder(topic.editor.input)
    }

    func overview() {
        present(nil)
        back.isHidden = last == nil
        blank.isHidden = !topics.isEmpty
        rows.subviews.forEach { $0.removeFromSuperview() }
        for topic in topics {
            let label = topic.title.isEmpty ? "新侧问" : topic.title
            let row = Action(look, label, icon: topic.promoted ? "arrow.triangle.branch" : "bubble.left",
                             text: label, style: last === topic ? .picked : .plain)
            row.leading = true
            row.perform = { [weak self, weak topic] in if let topic { self?.show(topic) } }
            rows.addSubview(row)
        }
        window?.makeFirstResponder(home)
    }

    func close(focus: Bool = true) {
        guard !isHidden else { return }
        visible?.cancelTransfer()
        isHidden = true
        toggle.style = .plain
        onChange?()
        if focus { onHome?() }
    }

    func placeDrawer(width: CGFloat, left: CGFloat, bottom: CGFloat) -> CGFloat {
        guard !isHidden else { return 0 }
        let gap = GlassMetrics.gutter
        let size = width < 710 ? width : min(540, max(370, (width * 0.42).rounded()))
        place(left + width - size, gap, size - gap, bottom - 2 * gap)
        return width < 710 ? 0 : size
    }

    override func layout() {
        super.layout()
        pane.frame = bounds
        visible?.frame = bounds
        index.frame = bounds
        let w = bounds.width, h = bounds.height
        header.place(19, 15, w - 38, 24)
        home.place(10, 46, 85, 30)
        back.place(98, 46, 100, 30)
        new.place(w - 114, 46, 100, 30)
        scroll.place(10, 85, w - 20, h - 100)
        blank.place(19, 105, w - 38, 22)
        rows.place(0, 0, scroll.contentSize.width, CGFloat(topics.count) * 38)
        for (i, row) in rows.subviews.enumerated() { row.place(0, CGFloat(i) * 38, rows.bounds.width, 34) }
    }
}
