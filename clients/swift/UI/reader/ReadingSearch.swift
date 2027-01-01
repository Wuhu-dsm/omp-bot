import SwiftUI
import OmpClient

struct ReadingHit {
    enum Destination {
        case message(String, Int), url(URL), links, top, resume
    }
    let text: String
    let detail: String
    let action: Destination
}

private extension ReadingHit {
    var group: String {
        switch action {
        case .message: "聊天"
        case .url(let url): url.scheme == "local" ? "文件" : "资料空间"
        default: "快捷操作"
        }
    }

    @MainActor func template(_ look: DesktopAppearance) -> NSImage? {
        switch action {
        case .message: detail == "我" ? symbol("person") : NianGaoIcon.bubble.image(look, size: 18)
        case .url(let url): url.scheme == "local" ? NianGaoIcon.file.image(look, size: 18) : symbol("link")
        case .top: symbol("arrow.up.to.line")
        case .resume: NianGaoIcon.compose.image(look, size: 18)
        case .links: symbol("link")
        }
    }
}

struct SearchRows: View {
    let look: DesktopAppearance
    let hits: [ReadingHit]
    let selected: Int
    let query, message: String
    let palette: Palette
    let isDark, motion: Bool
    let choose: (Int) -> Void

    var body: some View {
        let p = palette
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 2) {
                    ForEach(hits.indices, id: \.self) { i in
                        let current = hits[i]
                        VStack(alignment: .leading, spacing: 0) {
                            if i == 0 || hits[i - 1].group != current.group {
                                Text(current.group).font(.desktop(.labelStrong))
                                    .foregroundStyle(Color(nsColor: p.secondary))
                                    .padding(.horizontal, 10).padding(.top, 8).padding(.bottom, 4)
                            }
                            SearchResult(icon: "bubble.left", title: current.text, detail: current.detail,
                                         query: query, lines: 3, selected: i == selected, palette: p,
                                         motion: motion, template: current.template(look)) {
                                choose(i)
                            }
                        }.id(i)
                    }
                }
            }
            .overlay {
                if hits.isEmpty {
                    VStack(spacing: 6) {
                        NianGaoSymbol(.search, look, size: 28)
                        Text(message)
                    }.foregroundStyle(Color(nsColor: p.secondary))
                }
            }
            .task(id: selected) {
                if hits.indices.contains(selected) { proxy.scrollTo(selected) }
            }
            .id(query)
        }
        .font(.desktop(.label))
        .foregroundStyle(Color(nsColor: p.ink))
        .environment(\.colorScheme, isDark ? .dark : .light)
    }
}

private struct ScopeBar: View {
    let tabs: PanelTabs
    let dark: Bool
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) { tabs.fixedSize().padding(.vertical, 8) }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .overlay(alignment: .top) { Color(nsColor: tabs.palette.line).opacity(0.65).frame(height: DesktopStroke.separator) }
            .environment(\.colorScheme, dark ? .dark : .light)
    }
}

final class ReadingScopes: Plane {
    static let names = ["全部", "聊天", "操作", "资料空间", "文件", "文本", "用户"]
    var segmentCount: Int { Self.names.count }
    var selectedSegment = 0 { didSet { apply() } }
    var changed: (() -> Void)?
    private let theme: DesktopAppearance
    private lazy var host = NSHostingView(rootView: bar())

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        super.init(frame: .zero)
        host.matchContainer()
        host.autoresizingMask = [.width, .height]
        addSubview(host)
        setAccessibilityLabel("搜索范围")
    }

    required init?(coder: NSCoder) { nil }

    func apply() { host.rootView = bar() }

    func select(_ index: Int) {
        guard index != selectedSegment, Self.names.indices.contains(index) else { return }
        selectedSegment = index
        changed?()
    }

    private func bar() -> ScopeBar {
        let tabs = PanelTabs(names: Self.names, selected: selectedSegment, palette: theme.palette,
                             motion: theme.animatesControls) { [weak self] in self?.select($0) }
        return ScopeBar(tabs: tabs, dark: theme.isDark)
    }
}

final class ReadingSearch: DesktopOverlay, NSTextFieldDelegate {
    let scopes: ReadingScopes
    let header: SearchHeader
    var field: NSTextField { header.field }
    let linksOnly: Bool
    private let theme: DesktopAppearance
    private let panel: Panel
    private lazy var list = NSHostingView(rootView: rows())
    private var lookup: Task<Void, Never>?
    private var selected = -1
    private(set) var busy = false { didSet { header.loading(busy) } }
    private(set) var results = [ReadingHit]()
    private weak var transcript: TranscriptView?
    private let choose: (ReadingHit?, Bool) -> Void

    init(_ theme: DesktopAppearance, links: Bool, transcript: TranscriptView,
         choose: @escaping (ReadingHit?, Bool) -> Void) {
        self.theme = theme
        self.transcript = transcript
        self.choose = choose
        linksOnly = links
        panel = Panel(theme, .finder)
        scopes = ReadingScopes(theme)
        header = SearchHeader(theme, name: links ? "历史链接" : "搜索会话内容",
                              prompt: links ? nil : "搜索聊天、操作或文件…")
        super.init(frame: .zero)
        wantsLayer = true
        header.bind(self) { [weak self] in self?.choose(nil, false) }
        scopes.changed = { [weak self] in
            guard let self else { return }
            changeScope()
            window?.makeFirstResponder(field)
        }
        scopes.isHidden = links
        list.matchContainer()
        addSubview(panel)
        panel.install(header, scopes, list)
        apply()
        if theme.animatesControls {
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = 0
            fade.toValue = 1
            fade.duration = DesktopMotion.enterDuration
            layer?.add(fade, forKey: "search")
        }
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        panel.apply()
        header.apply()
        scopes.apply()
        layer?.backgroundColor = theme.palette.scrim.cgColor
        list.rootView = rows()
        needsLayout = true
    }

    override func layout() {
        super.layout()
        header.arrange(panel, in: bounds, results: list, footer: linksOnly ? nil : scopes)
    }

    override func mouseDown(with event: NSEvent) {
        if !panel.frame.contains(convert(event.locationInWindow, from: nil)) { choose(nil, false) }
    }

    override func viewWillMove(toSuperview newSuperview: NSView?) {
        if newSuperview == nil { lookup?.cancel() }
        super.viewWillMove(toSuperview: newSuperview)
    }

    func controlTextDidChange(_ obj: Notification) { changeScope() }
    func changeScope() { query(field.stringValue) }

    private func rows() -> SearchRows {
        SearchRows(look: theme, hits: results, selected: selected, query: field.stringValue, message: busy ? "正在查找…" : "无匹配项",
                   palette: theme.palette, isDark: theme.isDark, motion: theme.animatesControls) {
            [weak self] i in
            guard let self, results.indices.contains(i) else { return }
            choose(results[i], false)
        }
    }

    func handle(_ event: NSEvent) -> Bool {
        guard (field.currentEditor() as? NSTextView)?.hasMarkedText() != true else { return false }
        if event.keyCode == 53 { choose(nil, false); return true }
        if linksOnly, let letter = event.charactersIgnoringModifiers?.lowercased().utf8.first, (97...122).contains(letter) {
            let index = Int(letter) - 97
            if results.indices.contains(index) { choose(results[index], false) }
            return true
        }
        switch event.keyCode {
        case 125, 126:
            if results.isEmpty { return true }
            selected = selected < 0 ? (event.keyCode == 125 ? 0 : results.count - 1) :
                (selected + (event.keyCode == 125 ? 1 : -1) + results.count) % results.count
            list.rootView = rows()
            choose(results[selected], true)
            return true
        case 36, 76:
            if !results.isEmpty { choose(results[max(0, selected)], false) }
            return true
        default: return linksOnly
        }
    }

    func query(_ value: String) {
        lookup?.cancel()
        if field.stringValue != value { field.stringValue = value }
        let query = value.trimmingCharacters(in: .whitespaces)
        let scope = scopes.selectedSegment
        selected = -1
        results = []
        busy = true
        list.rootView = rows()
        let lines = transcript?.lines ?? []
        let sources = transcript?.visibleSources ?? []
        let summaries = transcript?.visibleSummaries ?? []
        let theme = theme
        let links = linksOnly
        func finish(_ hits: [ReadingHit]) {
            results = hits
            busy = false
            list.rootView = rows()
        }
        if links && lines.count < 100 {
            finish(Self.collect(lines[...], theme, query, scope, links, sources, summaries))
            return
        }
        lookup = Task { [weak self] in
            var hits = [ReadingHit]()
            if !links && (scope == 0 || scope == 2) {
                let commands: [(String, ReadingHit.Destination)] = [("查看历史链接", .links), ("跳到第一条消息", .top), ("继续写草稿", .resume)]
                for (text, action) in commands where query.isEmpty || text.localizedCaseInsensitiveContains(query) {
                    hits.append(.init(text: text, detail: "快捷操作", action: action))
                }
            }
            for start in stride(from: 0, to: lines.count, by: 64) {
                if Task.isCancelled { return }
                let slice = lines[start..<min(lines.count, start + 64)]
                hits += Self.collect(slice, theme, query, scope, links, sources, summaries)
                await Task.yield()
            }
            guard !Task.isCancelled, let self else { return }
            if links {
                hits = hits.enumerated().map { i, hit in
                    let key = i < 26 ? String(UnicodeScalar(65 + i)!) : "\(i + 1)"
                    return ReadingHit(text: hit.text, detail: key, action: hit.action)
                }
            }
            self.results = hits
            self.busy = false
            self.list.rootView = self.rows()
        }
    }

    private static func collect(_ lines: ArraySlice<TranscriptLine>, _ theme: DesktopAppearance, _ query: String,
                                _ scope: Int, _ links: Bool, _ sources: Set<String>, _ summaries: Set<String>) -> [ReadingHit] {
        if scope == 2 { return [] }
        var hits = [ReadingHit]()
        for line in lines {
            if !links && scope == 1 && !["assistant", "user"].contains(line.role) { continue }
            if !links && scope == 6 && line.role != "user" { continue }
            let raw: NSAttributedString
            if line.role == "user" {
                let span = PromptChips.presentation(PromptComposition(text: line.text, chips: line.chips))
                raw = PromptChips.SearchProjection(span).text
            } else if !line.text.contains(where: { "#*_`~[|:<>$\\".contains($0) }) {
                raw = NSAttributedString(string: line.text)
            } else {
                raw = ReadingMarkup(line, theme: theme, width: 520, sources: sources).text.withTableTabs
            }
            if !links && [0,1,5,6].contains(scope) {
                let who = line.role == "user" ? "我" : line.role == "assistant" ? "年糕" : "记录"
                let summary = summaries.contains(line.id) ? line.thinking : nil
                let visible = summary.map { ReadingText.matches(NSAttributedString(string: $0), query: query) } ?? []
                let matches = visible + ReadingText.matches(raw, query: query)
                for (number, part) in matches.enumerated() {
                    var snippet = part
                    if part.count > 160, let range = part.range(of: query, options: .caseInsensitive) {
                        let start = part.index(range.lowerBound, offsetBy: -44, limitedBy: part.startIndex) ?? part.startIndex
                        snippet = String(part[start...].prefix(160))
                    }
                    hits.append(.init(text: snippet, detail: who, action: .message(line.id, number)))
                }
            }
            guard links || scope == 3 || scope == 4 else { continue }
            raw.enumerateAttribute(.link, in: NSRange(location: 0, length: raw.length)) { value, range, _ in
                guard let url = value as? URL, PreviewPolicy.accept(url),
                      links || ((scope == 4) == (url.scheme == "local")) else { return }
                let label = (raw.string as NSString).substring(with: range)
                if !query.isEmpty && !label.localizedCaseInsensitiveContains(query) { return }
                let key = hits.count < 26 ? String(UnicodeScalar(65 + hits.count)!) : "\(hits.count + 1)"
                hits.append(.init(text: label, detail: links ? key : url.host ?? "", action: .url(url)))
            }
        }
        return hits
    }
}
