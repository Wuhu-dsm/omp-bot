import SwiftUI
import OmpClient

final class Completions: Plane {
    unowned let body: Workspace
    private var input: InputText { body.editor.input }
    private let surface: Panel
    private(set) var rows = [CompletionItem]()
    private var index = 0, active = 0
    private let roles = ReferenceTabs.keys
    private var start = 0, capacity = 10
    private var submenu: DesktopCommand?
    private var generation = 0
    private var references: Bool { token.hasPrefix("@") }
    var choosingModel: Bool { !isHidden && token.hasPrefix("^") }
    var scope: String { roles[active] }
    var resourceGeneration: String?
    private var token = ""
    private var range = NSRange()
    private var message = ""
    private lazy var tabs = NSHostingView(rootView: categories())
    private(set) lazy var list = NSHostingView(rootView: content())
    private var task: Task<Void, Never>?
    private var origin = NSRange()
    private var pending: String?
    private var predictedTurn: String?
    lazy var modelsMenu = ModelMenu(body)
    private var levels = [String: String]()
    private(set) var sentences = false
    let projectMenu = ProjectCommands()
    var handleWorkflow: ((String, String) -> Bool)?
    private var locked: String?
    private var typed: String? = ""
    private var navigated = false
    var resolve: ((String, String?) async throws -> MentionPage)?
    var predict: ((String, String, Bool) async throws -> (String, String)?)?
    var feedback: ((String, Bool) -> Void)?
    let ghost = caption()

    init(_ body: Workspace) {
        self.body = body
        surface = Panel(body.look, .right)
        super.init(frame: .zero)
        wantsLayer = true
        isHidden = true
        list.matchContainer()
        tabs.matchContainer()
        install(surface, tabs)
        surface.install(list)
        ghost.isHidden = true
        input.addSubview(ghost)
        body.editor.completionChanged = { [weak self] in self?.changed() }
        body.editor.submitCompletion = { [weak self] in self?.submit() ?? false }
        body.editor.onReplace = { [weak self] in self?.reset() }
        body.editor.onModel = { [weak self] in self?.pickModel() }
        body.editor.onSelection = { [weak self] in
            guard let self else { return }
            if origin != input.selectedRange() { dismiss() }
        }
    }

    required init?(coder: NSCoder) { nil }

    override func scrollWheel(with event: NSEvent) {
        guard rows.count > capacity, event.scrollingDeltaY != 0 else { return }
        start = min(rows.count - capacity, max(0, start + (event.scrollingDeltaY < 0 ? 1 : -1)))
        index = min(start + capacity - 1, max(index, start))
        refreshRows()
    }

    func apply() {
        surface.apply()
        ghost.textColor = body.look.palette.muted
        if !isHidden { refreshRows() }
    }

    private func refreshRows() {
        tabs.rootView = categories()
        list.rootView = content()
    }

    private func categories() -> ReferenceTabs {
        let theme = body.look
        let highlighted = rows.indices.contains(index) ? rows[index] : nil
        return ReferenceTabs(palette: theme.palette, motion: theme.animatesControls,
                             glass: theme.usesGlass, dark: theme.isDark, selected: active, typed: typed, highlighted: highlighted,
                             pick: { [weak self] in self?.category($0) },
                             confirm: { [weak self, generation] in
                                 guard let self, self.generation == generation else { return }
                                 self.select(self.index, execute: true)
                             })
    }

    private func content() -> ChoiceList {
        let offset = start, version = generation
        return ChoiceList(items: Array(rows.dropFirst(offset).prefix(capacity)), selected: index - offset,
                          palette: body.look.palette, motion: body.look.animatesControls,
                          action: { [weak self] in
                              guard let self, generation == version else { return }
                              select($0 + offset, execute: $1)
                          },
                          feedback: message, references: references)
    }

    private func revealSelection() {
        start = min(max(0, rows.count - capacity), min(index, max(start, index - capacity + 1)))
        refreshRows()
    }

    private static let listInset: CGFloat = 8
    private static let barGap: CGFloat = 6
    static let editorGap: CGFloat = 6

    private static var referenceControlsHeight: CGFloat { ReferenceTabs.height + barGap }
    static var referenceReserve: CGFloat {
        2 * listInset + referenceControlsHeight + CommandMenu.rowHeight + editorGap
    }
    private var controlsHeight: CGFloat { references ? Self.referenceControlsHeight : 0 }

    var panes: [SceneryView.Pane] {
        guard !isHidden else { return [] }
        return [body.scenery.pane(surface, opacity: alphaValue),
                body.scenery.pane(tabs, radius: tabs.bounds.height / 2, opacity: alphaValue)].compactMap { $0 }
    }

    var minimumHeight: CGFloat {
        if references { return Self.referenceReserve - Self.editorGap }
        let count = body.state.welcome && body.state.service?.project == true && token.hasPrefix("/") ? 10 : 2
        let visible = CGFloat(min(count, max(1, rows.count)))
        return 2 * Self.listInset + CommandMenu.rowHeight * visible
    }

    func position(ceiling: CGFloat) {
        guard !isHidden else { return }
        let editor = body.editor.frame, w = editor.width
        let available = editor.minY - Self.editorGap - ceiling
        let padding = 2 * Self.listInset
        let oldCapacity = capacity
        capacity = min(10, max(1, Int((available - padding - controlsHeight) / CommandMenu.rowHeight)))
        let content = CommandMenu.rowHeight * CGFloat(min(capacity, max(1, rows.count)))
        let panelHeight = content + padding
        let total = panelHeight + controlsHeight
        place(editor.minX, editor.minY - Self.editorGap - total, w, total)
        if capacity != oldCapacity { revealSelection() }
        surface.place(0, 0, w, panelHeight)
        list.place(Self.listInset, Self.listInset, w - padding, content)
        tabs.isHidden = !references
        if references { tabs.place(0, panelHeight + Self.barGap, w, ReferenceTabs.height) }
    }

    private func show(_ items: [CompletionItem], _ empty: String = "没有匹配项") {
        generation &+= 1
        rows = items
        message = references && items.isEmpty ? empty + "  ·  Esc 收起" : empty
        index = 0
        navigated = false
        start = 0
        isHidden = false
        body.resizeForCompletions()
        refreshRows()
    }

    func reset() {
        modelsMenu.setOnce(nil)
        locked = nil
        dismiss()
    }

    func dismiss(accepted: Bool = false) {
        projectMenu.cancel()
        task?.cancel()
        task = nil
        if let pending { feedback?(pending, accepted) }
        pending = nil
        ghost.isHidden = true
        body.editor.suggesting = false
        if !isHidden { isHidden = true; body.resizeForCompletions() }
        rows = []
        levels = [:]
        submenu = nil
    }

    private func changed() {
        let previous = locked
        locked = nil
        dismiss()
        origin = input.selectedRange()
        guard !body.editor.insertingCompletion, !body.editor.literalDraft, input.isEditable, !input.hasMarkedText(), origin.length == 0,
              let selection = Range(origin, in: input.string) else { return }
        let source = input.string
        let prefix = source[..<selection.lowerBound]
        let start: String.Index
        if prefix.hasPrefix("/") && !prefix.contains("\n") &&
            !(prefix.hasPrefix("/btw") && prefix.dropFirst(4).first?.isWhitespace == true) {
            start = prefix.startIndex
        } else if let i = prefix.lastIndex(where: { $0 == "@" || $0 == "^" }),
                  i == prefix.startIndex || prefix[prefix.index(before: i)].isWhitespace,
                  !prefix[i...].contains(where: \.isWhitespace) ||
                    (prefix[i...].hasPrefix("@\"") && !prefix[i...].dropFirst(2).contains(where: { $0 == "\"" || $0.isNewline })) {
            let offset = NSRange(i..<selection.lowerBound, in: source).location
            guard !input.chipRanges().contains(where: { NSLocationInRange(offset, $0) }) else { return }
            start = i
        } else {
            guard selection.lowerBound == source.endIndex, !prefix.contains("@s:") else { return }
            // Only frame the two IPC fields. The SDK decides word boundaries and prose eligibility.
            guard let tail = prefix.last, !tail.isWhitespace, prefix.utf16.count <= 20_000,
                  String(tail).utf16.count <= 96 else { return }
            request(String(prefix.dropLast()), String(tail), sentence: false)
            return
        }
        let oldLocation = range.location
        token = String(prefix[start...])
        range = NSRange(start..<selection.lowerBound, in: source)
        let query = String(token.dropFirst())
        switch token.first {
        case "/": commands()
        case "^":
            show(models(query).compactMap { id in
                guard let option = modelsMenu.option(id) else { return nil }
                let level = modelsMenu.preview(option)
                let status = option.levels.isEmpty ? "无推理档位" : "⇧ ← →  思考 · " + ModelSelection.label(level)
                return CompletionItem(id, "仅本轮 · " + option.capability, "shippingbox", title: option.title, status: status)
            }, "没有匹配的模型，按 Esc 收起")
        default:
            if oldLocation == range.location { locked = previous }
            if oldLocation != range.location || token == "@" && locked == nil { active = 0 }
            lookup()
        }
    }

    private func category(_ selected: Int) {
        if window?.firstResponder !== input { window?.makeFirstResponder(input) }
        active = selected
        locked = scope
        lookup()
    }

    private func lookup() {
        task?.cancel()
        typed = token == "@" ? "" : nil
        guard let resolve, token.utf16.count <= 512 else { show([], "引用服务不可用"); return }
        show([], "正在查找…")
        let version = body.editor.inputVersion
        task = Task { [weak self, token, locked, generation] in
            do {
                try await Task.sleep(for: .milliseconds(45))
                let page = try await resolve(token, locked)
                guard !Task.isCancelled, let self, generation == self.generation, !isHidden,
                      version == body.editor.inputVersion, input.isEditable, !input.hasMarkedText(),
                      origin == input.selectedRange() else { return }
                typed = page.typed ?? ""
                if let selected = roles.firstIndex(of: page.scope) { active = selected }
                resourceGeneration = page.generation
                let choices = page.items.compactMap { CompletionItem(mention: $0) }
                let category = typed == "" ? ReferenceTabs.labels[active] : ""
                if body.editor.attachments.project && choices.isEmpty && (scope == "int" || scope == "ssh") {
                    show([], "当前项目没有已授权且接通的" + ReferenceTabs.labels[active])
                } else { show(choices, "没有可用的" + category + "匹配项") }
            } catch {
                if !Task.isCancelled { self?.show([], "读取失败，请重新输入") }
            }
        }
    }

    private func insert(_ value: String) { body.editor.insertCompletion(value, replacing: range) }

    func select(_ row: Int, execute: Bool, completing: Bool = false) {
        guard rows.indices.contains(row), !rows[row].disabled, !isHidden,
              input.isEditable, !input.hasMarkedText(), origin == input.selectedRange(),
              let at = Range(range, in: input.string), input.string[at] == token else { return }
        let value = rows[row].value
        if window?.firstResponder !== input { window?.makeFirstResponder(input) }
        if references {
            guard let item = rows[row].mention else { return }
            locked = nil
            if item.directory {
                dismiss()
                input.insertText(item.replacement, replacementRange: range)
                return
            }
            let separated = input.string[at.upperBound...].first?.isWhitespace == true
            let insertion = separated ? item.value : item.replacement
            if body.editor.attachments.project && (item.kind == "s" || item.kind == "int") {
                show([], item.kind == "s" ? "正在确认保护引用…" : "正在确认集成资源…")
                task = confirmReference(item, insertion: insertion, replacing: range) { [weak self] in self?.show([], $0) }
            } else {
                dismiss()
                body.editor.insertReference(insertion, kind: item.kind, title: item.title, replacing: range)
            }
            return
        }
        if token.hasPrefix("/") {
            guard let command = DesktopCommand(rawValue: value) else {
                if let nav = projectMenu.navigation(value, token: token, completing: completing) {
                    guard NSMaxRange(range) == input.string.utf16.count else { return }
                    let original = token
                    dismiss()
                    if let completion = nav.completion {
                        insert(completion)
                        changed()
                    } else if !nav.argument.isEmpty && (nav.value == "/model" || nav.value == "/switch") {
                        show([], "正在核对模型和思考档位…")
                        projectMenu.resolve(nav.argument, body: body) { [weak self] choice in
                            guard let self else { return }
                            dismiss()
                            guard let choice else {
                                body.error.present("找不到已授权的模型或档位，已保留输入。")
                                return
                            }
                            insert("")
                            modelsMenu.request(choice)
                        }
                    } else {
                        insert("")
                        if handleWorkflow?(nav.value, nav.argument) != true {
                            body.editor.insertCompletion(original, replacing: input.selectedRange())
                        }
                    }
                } else if let text = projectMenu.action(value, token: token, run: handleWorkflow) {
                    dismiss()
                    insert(text)
                }
                return
            }
            guard !catalog.item(command).disabled else { return }
            if command == .usage && !execute {
                submenu = command
                commands()
            } else if command == .aside {
                dismiss()
                insert(PromptChips.sidePrefix)
                PromptChips.setCommand(true, in: input)
                body.editor.needsLayout = true
            } else {
                dismiss()
                insert("")
                perform(command)
            }
            return
        }
        if token.hasPrefix("^") {
            guard models("").contains(value) else { dismiss(); return }
            let choice = ModelSelection(model: value, effort: levels[value])
            dismiss()
            insert("")
            modelsMenu.setOnce(choice)
        }
    }

    private var bareSideTag: Bool {
        input.string == PromptChips.sidePrefix && PromptChips.command(in: input) != nil
    }

    private func submit() -> Bool {
        if body.editor.literalDraft { dismiss(); return false }
        guard !isHidden else {
            if bareSideTag {
                guard !catalog.item(.aside).disabled else { return true }
                body.editor.insertCompletion("", replacing: PromptChips.sideRange)
                perform(.aside)
                return true
            }
            // A dismissed action or restored filter cannot bypass list selection and reach the model.
            guard DesktopCommand.isAction(input.string) ||
                  body.state.service?.project == true && projectMenu.isUnavailable(input.string) else { return false }
            changed()
            return true
        }
        if rows.isEmpty && projectMenu.deferSubmit() { return true }
        if rows.isEmpty && !references && !token.hasPrefix("^") {
            let blocked = projectMenu.isUnavailable(input.string)
            dismiss()
            return blocked
        }
        select(index, execute: true)
        return true
    }

    func handle(_ event: NSEvent) -> Bool {
        guard window?.firstResponder === input && input.isEditable && !input.hasMarkedText() else { return false }
        let flags = event.modifierFlags.intersection([.control, .command, .option, .shift])
        if !ghost.isHidden && origin == input.selectedRange() && flags.isEmpty && [48, 124].contains(event.keyCode) {
            let hint = ghost.stringValue
            dismiss(accepted: true)
            body.editor.insertCompletion(hint, replacing: origin)
            return true
        }
        if isHidden && flags.isEmpty && [36, 76].contains(event.keyCode) && bareSideTag {
            return event.isARepeat || submit()
        }
        guard !isHidden || !ghost.isHidden else { return false }
        if flags.contains(.shift) && [36, 76].contains(event.keyCode) { dismiss(); return false }
        if event.keyCode == 53 { locked = nil; dismiss(); return true }
        guard !isHidden && (flags.isEmpty || flags == .shift) else { return false }
        switch event.keyCode {
        case 126, 125:
            guard !rows.isEmpty else { return true }
            navigated = true
            let next = index + (event.keyCode == 125 ? 1 : -1)
            index = references ? (next + rows.count) % rows.count : max(0, min(rows.count - 1, next))
            revealSelection()
        case 123, 124:
            if references, event.keyCode == 124, flags.isEmpty, !rows.isEmpty,
               let caret = Range(origin, in: input.string)?.lowerBound,
               input.string[caret...].first?.isNewline ?? true {
                if !event.isARepeat { select(index, execute: false) }
            } else if choosingModel, flags == .shift {
                if rows.indices.contains(index) {
                    let id = rows[index].value
                    if let option = modelsMenu.option(id),
                       let next = option.nextLevel(after: levels[id] ?? modelsMenu.preview(option), forward: event.keyCode == 124) {
                        levels[id] = next
                        rows[index].status = "⇧ ← →  思考 · " + ModelSelection.label(next)
                        list.rootView = content()
                    }
                }
            } else if event.keyCode == 123, token.hasPrefix("/"),
                      let parent = submenu ?? rows.first.flatMap({ DesktopCommand(rawValue: $0.value)?.parent }) {
                submenu = nil
                let filter = String(token.prefix { $0 != " " })
                show(catalog.matching(filter))
                index = rows.firstIndex { $0.value == parent.rawValue } ?? 0
                revealSelection()
            } else if event.keyCode == 124, token.hasPrefix("/"), rows.indices.contains(index),
                      let parent = DesktopCommand(rawValue: rows[index].value), parent.hasChildren {
                select(index, execute: false)
            } else { return false }
        case 48 where references && typed == "" && (!navigated || flags == .shift):
            category((active + (flags == .shift ? roles.count - 1 : 1)) % roles.count)
        case 48 where references && flags == .shift: return true
        case 48:
            if !event.isARepeat { select(index, execute: token.hasPrefix("/") && rows.count == 1, completing: true) }
        case 36, 76: return event.isARepeat || submit()
        default: return false
        }
        return true
    }

    func finished(_ id: String) {
        guard sentences && predictedTurn != id && input.isEditable && input.string.isEmpty &&
              body.state.service?.configured == true && !input.hasMarkedText() else { return }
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
            ghost.place(point.x, point.y + 1, input.bounds.width - point.x, input.defaultParagraphStyle?.minimumLineHeight ?? body.look.composerRole.lineHeight)
            body.editor.suggesting = true
            ghost.isHidden = false
        }
    }

    private var catalog: CommandMenu {
        let service = body.state.service
        return CommandMenu(predictable: body.state.connected && service?.configured == true,
                           sentences: sentences, canAsk: body.state.connected && body.state.editable)
    }

    private func commands() {
        let local = catalog.matching(token, parent: submenu)
        show(local)
        guard submenu == nil else { projectMenu.cancel(); return }
        projectMenu.search(token, body: body, bound: handleWorkflow != nil) { [weak self] additional, deferred in
            guard let self, !isHidden else { return }
            show(local + additional)
            if deferred { body.editor.submit() }
        }
    }

    private func perform(_ command: DesktopCommand) {
        switch command {
        case .aside: body.aside.open()
        case .usage, .overview: body.status.showUsage()
        case .context: body.status.showUsage(.context)
        case .prediction: sentences.toggle()
        }
    }
}
