import SwiftUI
import OmpClient

final class Completions: Plane {
    unowned let body: Workspace
    private var input: InputText { body.editor.input }
    private let surface: Panel
    private(set) var rows = [CompletionItem]()
    private var index = 0
    private var active = 0
    private let roles = ReferenceTabs.keys
    private var start = 0
    var search: (() -> Void)?
    private var references: Bool { token.hasPrefix("@") }
    var scope: String { roles[active] }
    private var token = ""
    private var range = NSRange()
    private var message = ""
    private lazy var tabs = NSHostingView(rootView: categories())
    private(set) lazy var list = NSHostingView(rootView: content())
    private var task: Task<Void, Never>?
    private var origin = NSRange()
    private var pending: String?
    private var predictedTurn: String?
    private var isPicking = false
    private var selectedModels = [String?: String]()
    var sessionModel: String? { selectedModels[body.state.selected] }
    private(set) var once: String?
    private(set) var sentences = false
    var resolve: ((String, String) async throws -> [String])?
    var predict: ((String, String, Bool) async throws -> (String, String)?)?
    var feedback: ((String, Bool) -> Void)?
    let ghost = caption()

    init(_ body: Workspace) {
        self.body = body
        surface = Panel(body.look, .notice)
        super.init(frame: .zero)
        isHidden = true
        list.matchContainer()
        tabs.matchContainer()
        install(surface)
        surface.install(tabs, list)
        ghost.isHidden = true
        input.addSubview(ghost)
        body.editor.completionChanged = { [weak self] in self?.changed() }
        body.editor.onReplace = { [weak self] in self?.reset() }
        body.editor.onModel = { [weak self] in self?.pickModel() }
        body.editor.onSelection = { [weak self] in
            guard let self else { return }
            if origin != input.selectedRange() { dismiss() }
        }
    }

    required init?(coder: NSCoder) { nil }

    func bind(_ session: DesktopSession) {
        resolve = { [weak session] scope, query in
            guard let connection = session?.connection else { throw ClientError.disconnected }
            return try await connection.references(scope: scope, query: query)
        }
        predict = { [weak session] before, prefix, sentence in
            guard let session, let connection = session.connection else { return nil }
            return try await connection.predict(before: before, prefix: prefix,
                after: sentence ? session.active?.id : nil, conversation: session.selection)
        }
        feedback = { [weak session] ticket, accepted in
            if let connection = session?.connection { Task { try? await connection.feedback(ticket, accepted: accepted) } }
        }
    }

    override func scrollWheel(with event: NSEvent) {
        guard rows.count > 10, event.scrollingDeltaY != 0 else { return }
        start = min(rows.count - 10, max(0, start + (event.scrollingDeltaY < 0 ? 1 : -1)))
        list.rootView = content()
    }

    private func categories() -> ReferenceTabs {
        ReferenceTabs(theme: body.look, selected: active) { [weak self] in self?.category($0) }
    }

    private func content() -> ChoiceList {
        let offset = start
        return ChoiceList(items: Array(rows.dropFirst(offset).prefix(10)), selected: index - offset, theme: body.look,
                          action: { [weak self] in self?.select($0 + offset, execute: $1) },
                          feedback: message, preview: references && frame.width > 500 && rows.count > 3)
    }

    func position() {
        guard !isHidden else { return }
        let w = min(body.editor.frame.width, 640)
        let h: CGFloat = 16 + (references ? 34 : 0) + CGFloat(min(10, max(1, rows.count))) * 32
        let anchor = input.convert(.zero as NSPoint, to: body)
        let y = min(body.bounds.height - h - 8, max(6, anchor.y - h - 12))
        place(body.editor.frame.minX, y, w, h)
        surface.frame = bounds
        tabs.isHidden = !references
        tabs.place(8, 8, w - 16, 28)
        let head: CGFloat = references ? 42 : 8
        list.place(8, head, w - 16, h - head - 8)
    }

    private func show(_ items: [CompletionItem], _ empty: String = "没有匹配项") {
        rows = items
        message = empty
        index = 0
        start = 0
        let entering = isHidden
        isHidden = false
        body.needsLayout = true
        position()
        tabs.rootView = categories()
        list.rootView = content()
        if entering && body.look.animatesControls {
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.duration = GlassMotion.hoverDuration
            fade.fromValue = 0
            fade.toValue = 1
            layer?.add(fade, forKey: "entry")
        }
    }

    func reset() {
        once = nil
        dismiss()
    }

    func dismiss(accepted: Bool = false) {
        task?.cancel()
        task = nil
        if let pending { feedback?(pending, accepted) }
        pending = nil
        ghost.isHidden = true
        body.editor.suggesting = false
        if !isHidden { isHidden = true; body.needsLayout = true }
        rows = []
    }

    private func changed() {
        dismiss()
        origin = input.selectedRange()
        guard !isPicking, input.isEditable, !input.hasMarkedText(), origin.length == 0,
              let selection = Range(origin, in: input.string) else { return }
        let source = input.string
        let prefix = source[..<selection.lowerBound]
        let start: String.Index
        if prefix.hasPrefix("/") && !prefix.contains("\n") {
            start = prefix.startIndex
        } else if let i = prefix.lastIndex(where: { $0 == "@" || $0 == "^" }),
                  i == prefix.startIndex || prefix[prefix.index(before: i)].isWhitespace,
                  !prefix[i...].contains(where: \.isWhitespace) {
            start = i
        } else {
            guard selection.lowerBound == source.endIndex, !prefix.contains("@s:") else { return }
            let word = prefix.reversed().prefix { $0.isLetter }.reversed()
            guard word.count >= 2 && word.count <= 32 else { return }
            let before = String(prefix.dropLast(word.count).suffix(56))
            guard before.utf16.count <= 256 && String(word).utf16.count <= 96 else { return }
            request(before, String(word), sentence: false)
            return
        }
        token = String(prefix[start...])
        range = NSRange(start..<selection.lowerBound, in: source)
        let query = String(token.dropFirst())
        switch token.first {
        case "/": commands()
        case "^":
            let status = body.state.service?.chatOnly == true ? "思考 · 低" : "无推理档位"
            show(models(query).map { CompletionItem($0, "仅本轮", "shippingbox", status: status) })
        default:
            let marker = query.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
            category(marker.count > 1 ? roles.firstIndex(of: String(marker[0])) ?? 0 : 0)
        }
    }

    private func models(_ query: String) -> [String] {
        guard let model = body.state.service?.model, body.state.connected, body.state.service?.configured == true,
              query.isEmpty || model.localizedCaseInsensitiveContains(query) else { return [] }
        return [model]
    }

    private func category(_ selected: Int) {
        task?.cancel()
        active = selected
        let marker = token.dropFirst().split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
        let query = String(marker.last ?? "")
        let list = body.sidebar.host.rootView
        switch scope {
        case "m": showReferences(models(query))
        case "chat":
            showReferences(list.runs.map(\.conversation).filter {
                query.isEmpty || $0.localizedCaseInsensitiveContains(query) ||
                list.names[$0]?.localizedCaseInsensitiveContains(query) == true
            })
        case "s":
            showReferences(body.editor.completionSecretNames().filter {
                query.isEmpty || $0.localizedCaseInsensitiveContains(query)
            })
        case "file", "git":
            guard let resolve, query.utf16.count <= 512 else { show([], "引用服务不可用"); return }
            show([], "正在查找…")
            task = Task { [weak self, scope] in
                do {
                    try await Task.sleep(for: .milliseconds(55))
                    let names = try await resolve(scope, query)
                    guard !Task.isCancelled else { return }
                    self?.showReferences(names)
                } catch {
                    if !Task.isCancelled { self?.show([], "读取失败，请重新输入") }
                }
            }
        default: show([], "当前工作区未配置" + ReferenceTabs.labels[selected])
        }
    }

    private func showReferences(_ names: [String]) {
        let prefix = scope == "file" ? "@" : "@\(scope):"
        let icon = ReferenceTabs.icons[active]
        show(names.map { name in
            let quoted = name.contains(" ") ? "\"\(name)\"" : name
            let caption = scope == "chat" ? body.sidebar.host.rootView.names[name] : nil
            return CompletionItem(prefix + quoted, ReferenceTabs.labels[active], icon, title: caption ?? name)
        })
    }

    private func insert(_ value: String) {
        isPicking = true
        defer { isPicking = false }
        input.insertText(value, replacementRange: range)
    }

    func select(_ row: Int, execute: Bool) {
        guard rows.indices.contains(row), !rows[row].disabled, !isHidden,
              input.isEditable, !input.hasMarkedText(), origin == input.selectedRange(),
              let at = Range(range, in: input.string), input.string[at] == token else { return }
        let value = rows[row].value
        dismiss()
        if references {
            insert(value)
        } else if token.hasPrefix("^") {
            once = value
            insert("")
            body.editor.showModel(value + " · 本轮")
        } else if execute {
            if value == "/prediction" {
                insert("/prediction ")
                changed()
                return
            }
            insert("")
            perform(value)
        } else {
            insert(value)
            changed()
        }
    }

    func handle(_ event: NSEvent) -> Bool {
        guard window?.firstResponder === input && input.isEditable && !input.hasMarkedText() else { return false }
        let flags = event.modifierFlags.intersection([.control, .command, .option, .shift])
        if !ghost.isHidden && origin == input.selectedRange() && flags.isEmpty && [48, 124].contains(event.keyCode) {
            let hint = ghost.stringValue
            dismiss(accepted: true)
            isPicking = true
            input.insertText(hint, replacementRange: origin)
            isPicking = false
            return true
        }
        guard !isHidden || !ghost.isHidden else { return false }
        if flags.contains(.shift) && [36, 76].contains(event.keyCode) { dismiss(); return false }
        if event.keyCode == 53 { dismiss(); return true }
        guard !isHidden && (flags.isEmpty || flags == .shift) else { return false }
        switch event.keyCode {
        case 126, 125:
            index = max(0, min(rows.count - 1, index + (event.keyCode == 125 ? 1 : -1)))
            start = min(index, max(start, index - 9))
            list.rootView = content()
        case 123, 124:
            if token.hasPrefix("^"), flags == .shift {
                if rows.indices.contains(index) {
                    rows[index].status = "无其他档位"
                    list.rootView = content()
                }
            } else if event.keyCode == 123 && token.hasPrefix("/") && token.contains(" ") {
                insert(String(token.prefix { $0 != " " }))
                changed()
            } else if event.keyCode == 124 && (token == "/usage" || token == "/prediction") {
                insert(token + " ")
                changed()
            } else { return false }
        case 48 where references:
            category((active + (flags == .shift ? roles.count - 1 : 1)) % roles.count)
        case 48, 36, 76:
            if rows.isEmpty && !references && event.keyCode != 48 { dismiss(); return false }
            if !event.isARepeat { select(index, execute: event.keyCode != 48) }
        default: return false
        }
        return true
    }

    func finished(_ id: String) {
        guard sentences && predictedTurn != id && input.isEditable && input.string.isEmpty &&
              body.state.service?.chatOnly != true && !input.hasMarkedText() else { return }
        predictedTurn = id
        origin = input.selectedRange()
        request("", "", sentence: true)
    }

    private func request(_ before: String, _ word: String, sentence: Bool) {
        guard let predict else { return }
        task = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(130))
            guard !Task.isCancelled, let (suffix, ticket) = try? await predict(before, word, sentence),
                  !Task.isCancelled, let self, input.selectedRange() == origin && !input.hasMarkedText(),
                  input.isEditable && input.string.utf16.count == origin.location else { return }
            guard let layout = input.layoutManager, let container = input.textContainer else { return }
            layout.ensureLayout(for: container)
            let end = origin.location
            var point = NSPoint.zero
            if end > 0 {
                let rect = layout.boundingRect(forGlyphRange: NSRange(location: layout.glyphIndexForCharacter(at: end-1),
                                                                      length: 1), in: container)
                point = NSPoint(x: rect.maxX, y: rect.minY)
            }
            guard input.bounds.width - point.x > 10 else { return }
            pending = ticket
            ghost.font = input.font
            ghost.textColor = body.look.palette.muted
            ghost.stringValue = suffix
            ghost.place(point.x, point.y + 1, input.bounds.width - point.x, body.look.hasScenery ? 23 : 22)
            body.editor.suggesting = true
            ghost.isHidden = false
        }
    }
}

extension Completions {
    private func commands() {
        let gauge = "gauge.with.dots.needle.50percent"
        let sentence = "text.cursor"
        let unavailable = body.state.service?.chatOnly == true || body.state.service?.configured != true
        let items: [CompletionItem]
        if token.hasPrefix("/usage ") {
            items = [.init("/usage show", "查看本次会话用量", gauge),
                     .init("/usage context", "查看上下文占用", gauge)]
        } else if token.hasPrefix("/prediction ") {
            items = [.init("/prediction on", unavailable ? "当前服务未开放预测请求" : "开启整句建议 · 额外消耗模型用量",
                           sentence, disabled: unavailable),
                     .init("/prediction off", "关闭整句建议", sentence)]
        } else {
            items = [
                .init("/usage", "会话用量", gauge, status: "→"),
                .init("/model", "选择会话模型", "shippingbox", disabled: models("").isEmpty),
                .init("/help", "快捷键", "questionmark.circle", status: "F1"),
                .init("/history", "搜索输入历史", "clock.arrow.circlepath", status: "⌘ R"),
                .init("/session", "切换会话", "bubble.left.and.bubble.right", status: "⌘ K"),
                .init("/new", "新建会话", "square.and.pencil"),
                .init("/theme", "切换明暗主题", "sun.max"),
                .init("/appearance", "外观设置", "paintbrush"),
                .init("/sidebar", "切换侧边栏", "sidebar.left", status: "⌘ B"),
                .init("/thinking", "展开或收起思考", "brain", status: "⌘ T"),
                .init("/service", "会话与服务", "info.circle"),
                .init("/search", "搜索当前会话", "magnifyingglass", disabled: search == nil || body.state.welcome),
                .init("/prediction", "整句建议 · 额外消耗模型用量", sentence, status: sentences ? "已开 →" : "已关 →"),
                .init("/stop", "中断执行", "stop.circle", disabled: !body.state.interruptible,
                      status: body.state.interruptible ? "Esc" : "无执行中任务")
            ]
        }
        show(items.filter { $0.value.hasPrefix(token) })
    }

    private func perform(_ value: String) {
        switch value {
        case "/usage", "/usage show": body.status.showUsage()
        case "/usage context": body.status.showUsage(.context)
        case "/model": pickModel()
        case "/help": body.openShortcuts(.help)
        case "/history": body.openShortcuts(.history)
        case "/session": body.openShortcuts(.sessions)
        case "/new": body.onHome?()
        case "/theme": body.look.toggleTheme()
        case "/appearance": body.toggleInspector(appearance: true)
        case "/sidebar": body.toggleSidebar()
        case "/thinking": body.transcript.toggleThinking()
        case "/service": body.toggleInspector()
        case "/search": search?()
        case "/prediction on": sentences = true
        case "/prediction off": sentences = false
        case "/stop": if body.state.interruptible { body.editor.onCancel?() }
        default: break
        }
    }

    var modelRows: [ShortcutPanel.Row] {
        let source = body.state.service?.chatOnly == true ? "Kimi" : "本地回环"
        return models("").map { .init(key: $0, label: "\(source)   ·   \($0)    当前对话   ·   暂无性能指标") }
    }

    func pickModel() {
        guard input.isEditable, !input.hasMarkedText(), !modelRows.isEmpty else { return }
        body.openShortcuts(.model)
    }

    func confirmModel(_ model: String) {
        guard input.isEditable, models("").contains(model), sessionModel != model else { return }
        selectedModels[body.state.selected] = model
        if once == nil { body.editor.showModel(model) }
    }
}
