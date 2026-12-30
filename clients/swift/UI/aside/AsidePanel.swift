import AppKit
import OmpClient

final class AsidePanel: ContentDrawer {
    let home, back, new: Action
    private let header = caption("侧问概览")
    private let blank = caption("还没有侧问")
    private lazy var navigation = GlassHost(theme, radius: 15)
    private lazy var createGlass = GlassHost(theme, radius: 15)
    private lazy var selection = GlassHost(theme, radius: GlassMetrics.controlRadius)
    private let index = Plane()
    private let scroll = NSScrollView()
    private let rows = Plane()
    private let path: URL
    private var visible: AsideDetail?
    private var last: AsideDetail?
    private var writable = false
    private var available = false
    private var drafts = [String: [AsideDetail]]()
    private(set) var topics: [AsideDetail] = []
    var onOpen: ((AsideDetail) -> Void)?
    var onHome: (() -> Void)?

    init(_ theme: DesktopAppearance, path: URL) {
        self.path = path
        home = Action(theme, "查看主会话", icon: "chevron.left", text: "主会话")
        back = Action(theme, "返回侧问", icon: "arrow.uturn.forward", text: "返回侧问")
        new = Action(theme, "新建侧问", icon: "plus", text: "新建侧问", style: .subtle)
        super.init(theme, subject: "侧问")
        setAccessibilityLabel("侧边聊天")
        panel.install(index)
        index.install(navigation, createGlass, header, home, back, new, scroll, blank)
        scroll.drawsBackground = false
        scroll.documentView = rows
        scroll.hasVerticalScroller = true
        scroll.scrollerStyle = .overlay
        scroll.autohidesScrollers = true
        home.perform = { [weak self] in self?.close() }
        back.perform = { [weak self] in if let topic = self?.last { self?.show(topic) } }
        new.perform = { [weak self] in _ = self?.create() }
        onClose = { [weak self] in self?.close() }
        apply()
    }

    required init?(coder: NSCoder) { nil }

    override func apply() {
        super.apply()
        for host in [navigation, createGlass, selection] { host.apply(theme) }
        header.font = theme.font(.bodyStrong)
        header.textColor = theme.palette.ink
        blank.font = theme.font(.label)
        blank.textColor = theme.palette.secondary
        for control in [home, new, back] + rows.subviews { control.needsDisplay = true }
        topics.forEach { $0.apply() }
    }

    func update(_ state: WorkspaceState) {
        available = state.connected && state.review == nil && state.approval == nil
        writable = state.editable && available
        new.isHidden = !writable
        createGlass.isHidden = new.isHidden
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
                let topic = AsideDetail(theme, workspace: path, id: item.id, parent: parent)
                topic.restore(item)
                topics.append(topic)
                installTopic(topic)
            }
        }
        if presented && visible == nil { overview() }
    }

    private var parentID = ""
    private func installTopic(_ topic: AsideDetail) {
        topic.isHidden = true
        topic.overview.perform = { [weak self] in self?.overview() }
        panel.addSubview(topic)
    }

    func open() {
        guard available else { return }
        if let visible { show(visible) }
        else if topics.isEmpty && writable { new.perform?() }
        else { overview() }
    }

    @discardableResult
    func create(_ id: String = "side-" + UUID().uuidString) -> AsideDetail {
        let topic = AsideDetail(theme, workspace: path, id: id, parent: parentID)
        topics.insert(topic, at: 0)
        installTopic(topic)
        show(topic)
        return topic
    }

    private func present(_ topic: AsideDetail?) {
        visible?.isHidden = true
        visible?.cancelTransfer()
        visible = topic
        index.isHidden = topic != nil
        present()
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
        if last != nil { rows.addSubview(selection) }
        for topic in topics {
            let label = topic.title.isEmpty ? "新侧问" : topic.title
            let row = Action(theme, label, icon: topic.promoted ? "arrow.triangle.branch" : "bubble.left",
                             text: label, style: last === topic ? .picked : .plain)
            row.leading = true
            row.perform = { [weak self, weak topic] in if let topic { self?.show(topic) } }
            rows.addSubview(row)
        }
        window?.makeFirstResponder(home)
    }

    func close(focus: Bool = true) {
        guard presented else { return }
        visible?.cancelTransfer()
        dismissDrawer()
        if focus { onHome?() }
    }

    override func layout() {
        super.layout()
        visible?.frame = bounds
        index.frame = bounds
        let w = bounds.width, h = bounds.height
        header.place(19, 13, w - 100, 24)
        navigation.place(10, 46, back.isHidden ? 85 : 188, 30)
        home.place(10, 46, 85, 30)
        back.place(98, 46, 100, 30)
        new.place(w - 114, 46, 100, 30)
        createGlass.frame = new.frame
        scroll.place(10, 85, w - 20, h - 100)
        blank.place(19, 105, w - 38, 22)
        rows.place(0, 0, scroll.contentSize.width, CGFloat(topics.count) * 38)
        for (i, row) in rows.subviews.compactMap({ $0 as? Action }).enumerated() {
            row.place(0, CGFloat(i) * 38, rows.bounds.width, 34)
            if row.style == .picked { selection.frame = row.frame }
        }
    }
}
