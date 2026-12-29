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

struct SearchRows: View {
    let hits: [ReadingHit]
    let selected: Int
    let message: String
    let palette: Palette
    let isDark, motion: Bool
    let choose: (Int) -> Void

    var body: some View {
        let p = palette
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 3) {
                    if hits.isEmpty {
                        Text(message).foregroundStyle(Color(nsColor: p.secondary)).padding(12)
                    }
                    ForEach(hits.indices, id: \.self) { i in
                        let current = hits[i]
                        Button { choose(i) } label: {
                            HStack(spacing: 12) {
                                Text(current.text).lineLimit(3).multilineTextAlignment(.leading)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                Text(current.detail).font(.system(size: 11)).lineLimit(1)
                                    .foregroundStyle(Color(nsColor: p.secondary))
                            }
                            .padding(.horizontal, 10).padding(.vertical, 8)
                            .background {
                                if i == selected {
                                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                                        .fill(Color(nsColor: p.picked))
                                }
                            }
                        }
                        .buttonStyle(GlassPress(motion: motion))
                        .accessibilityAddTraits(i == selected ? [.isSelected] : [])
                        .id(i)
                    }
                }
            }
            .task(id: selected) {
                if selected >= 0 { proxy.scrollTo(selected, anchor: .center) }
            }
        }
        .font(.system(size: 13))
        .foregroundStyle(Color(nsColor: p.ink))
        .environment(\.colorScheme, isDark ? .dark : .light)
    }
}

final class ReadingSearch: Plane, NSSearchFieldDelegate {
    private static let names = ["全部", "聊天", "操作", "资料空间", "文件", "文本", "用户"]
    let scopes = NSSegmentedControl(labels: names, trackingMode: .selectOne, target: nil, action: nil)
    let field = NSSearchField()
    let linksOnly: Bool
    private let theme: DesktopAppearance
    private let panel: Panel
    private let close: Action
    private let heading = caption()
    private lazy var list = NSHostingView(rootView: rows())
    private var lookup: Task<Void, Never>?
    private var selected = -1
    private(set) var busy = false
    private(set) var results = [ReadingHit]()
    private weak var transcript: TranscriptView?
    private let choose: (ReadingHit?, Bool) -> Void

    init(_ theme: DesktopAppearance, links: Bool, transcript: TranscriptView,
         choose: @escaping (ReadingHit?, Bool) -> Void) {
        self.theme = theme
        self.transcript = transcript
        self.choose = choose
        linksOnly = links
        panel = Panel(theme, .notice)
        close = Action(theme, "关闭", icon: "xmark")
        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = theme.palette.scrim.cgColor
        heading.stringValue = links ? "历史链接" : "搜索会话内容"
        heading.textColor = theme.palette.ink
        heading.font = theme.font(14, weight: .semibold)
        field.delegate = self
        field.isHidden = links
        scopes.selectedSegment = 0
        scopes.target = self
        scopes.action = #selector(changeScope)
        scopes.isHidden = links
        scopes.setAccessibilityLabel("搜索范围")
        close.perform = { [weak self] in self?.choose(nil, false) }
        list.matchContainer()
        addSubview(panel)
        panel.install(heading, field, scopes, close, list)
        apply()
        if theme.animatesControls {
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = 0
            fade.toValue = 1
            fade.duration = GlassMotion.hoverDuration
            layer?.add(fade, forKey: "search")
        }
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        panel.apply()
        styleInsetField(field, in: theme, placeholder: linksOnly ? "按字母打开链接" : "在会话中搜索")
        layer?.backgroundColor = theme.palette.scrim.cgColor
        heading.textColor = theme.palette.ink
        close.needsDisplay = true
        list.rootView = rows()
    }

    override func layout() {
        super.layout()
        let w = min(570, max(0, bounds.width - 48)), h = min(450, max(0, bounds.height - 80))
        panel.place(bounds.midX - w/2, bounds.midY - h/2, w, h)
        heading.place(18, 14, w - 62, 22)
        close.place(w - 42, 8, 30, 30)
        field.place(16, 45, w - 32, 28)
        scopes.place(14, h - 40, w - 28, 26)
        list.place(12, linksOnly ? 48 : 82, w - 24, h - (linksOnly ? 62 : 132))
    }

    override func mouseDown(with event: NSEvent) {
        if !panel.frame.contains(convert(event.locationInWindow, from: nil)) { choose(nil, false) }
    }

    override func viewWillMove(toSuperview newSuperview: NSView?) {
        if newSuperview == nil { lookup?.cancel() }
        super.viewWillMove(toSuperview: newSuperview)
    }

    func controlTextDidChange(_ obj: Notification) { changeScope() }
    @objc func changeScope() { query(field.stringValue) }

    private func rows() -> SearchRows {
        SearchRows(hits: results, selected: selected, message: busy ? "正在查找…" : "没有匹配项",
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
        let theme = theme
        let links = linksOnly
        func finish(_ hits: [ReadingHit]) {
            results = hits
            busy = false
            list.rootView = rows()
        }
        if links && lines.count < 100 {
            finish(Self.collect(lines[...], theme, query, scope, links, sources))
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
                hits += Self.collect(slice, theme, query, scope, links, sources)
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
                                _ scope: Int, _ links: Bool, _ sources: Set<String>) -> [ReadingHit] {
        if scope == 2 { return [] }
        var hits = [ReadingHit]()
        for line in lines {
            if !links && scope == 1 && !["assistant", "user"].contains(line.role) { continue }
            if !links && scope == 6 && line.role != "user" { continue }
            let raw: NSAttributedString
            if line.role == "user" {
                raw = PromptChips.presentation(PromptComposition(text: line.text, chips: line.chips))
            } else if !line.text.contains(where: { "#*_`~[|:<>$\\".contains($0) }) {
                raw = NSAttributedString(string: line.text)
            } else {
                raw = ReadingMarkup(line, theme: theme, width: 520, sources: sources).text.withTableTabs
            }
            if !links && [0,1,5,6].contains(scope) {
                let who = line.role == "user" ? "我" : line.role == "assistant" ? "catboy" : "记录"
                for (number, part) in ReadingText.matches(raw, query: query).enumerated() {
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
