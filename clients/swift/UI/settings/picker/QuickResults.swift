import SwiftUI
import OmpClient

struct QuickEntry: Identifiable {
    let model: String
    let title: String
    var option: ModelOption?
    var info: ModelCenter.Item?
    var role: ModelCenter.Role?
    var tags = [String]()
    var recent = false
    var id: String { role.map { "@" + $0.id } ?? model }
    var selector: String { info?.selector ?? option?.selector ?? model }
    var reset: Bool { model.isEmpty }
}

extension ModelOption {
    /// Both the picker and a typed switch use the SDK's projected effort ladder.
    func projectedEffort(_ pending: String?, from info: ModelCenter.Item?) -> String? {
        guard !levels.isEmpty else { return nil }
        if let pending {
            if levels.contains(pending) { return pending }
            if let mapped = info?.clamped?[pending] { return mapped }
        }
        return defaultLevel
    }
}

/// Pointer movement must have no side effects. Model rows and the scope rail
/// use selection, keyboard focus and press feedback only.
private struct ChooseStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.contentShape(Rectangle()).opacity(configuration.isPressed ? 0.68 : 1)
    }
}

struct ProviderRail: View {
    let look: DesktopAppearance
    let providers: [String]
    let selected: String?
    let task, allowsTasks: Bool
    let toggleTask, cycleEffort: () -> Void
    let pick: (String?) -> Void

    var body: some View {
        let p = look.palette
        VStack(spacing: 2) {
            Button(action: toggleTask) {
                Image(systemName: "person.2").frame(width: 34, height: 31)
                    .background { if task { GlassSelection(palette: p) } }
            }
            .disabled(!allowsTasks).accessibilityLabel(task ? "回到主会话" : "切换任务模型")
            .accessibilityValue(task ? "已选" : "未选")
            Rectangle().fill(Color(nsColor: p.line)).frame(height: GlassStroke.separator)
            ScrollView(.vertical, showsIndicators: false) {
                VStack(spacing: 3) {
                    ForEach(providers, id: \.self) { id in
                        Button { pick(id == selected ? nil : id) } label: {
                            ProviderMark(id: id, size: 18, look: look).frame(width: 34, height: 33)
                                .background { if id == selected { GlassSelection(palette: p) } }
                        }.accessibilityLabel(ModelRoleName.provider(id))
                            .accessibilityValue(id == selected ? "已选" : "未选")
                    }
                }.padding(.top, 3)
            }
            if !task {
                Button(action: cycleEffort) {
                    Image(systemName: "brain").frame(width: 34, height: 39)
                        .foregroundStyle(Color(nsColor: p.accent))
                }.accessibilityLabel("轮换思考档位")
            }
        }
        .padding(.vertical, 4)
        .foregroundStyle(Color(nsColor: p.secondary))
        .buttonStyle(ChooseStyle())
        .font(.system(size: 14))
        .overlay(alignment: .trailing) { Color(nsColor: p.line).frame(width: GlassStroke.separator) }
    }
}

struct QuickMetrics: View {
    let item: ModelCenter.Item?
    let headings: Bool
    let narrow: Bool
    let roles: Bool
    let palette: Palette

    private func number(_ value: Double?) -> String {
        value?.formatted(.number.precision(.fractionLength(0...3))) ?? "—"
    }

    private var price: String {
        guard let cost = item?.cost else { return "—" }
        return "$\(number(cost.input)) · \(number(cost.output))"
    }

    var body: some View {
        HStack(spacing: 4) {
            if roles && !narrow {
                Text(headings ? "上下文" : item?.context.formatted(.number.notation(.compactName)) ?? "—")
                    .frame(width: 84, alignment: .trailing)
            } else if !narrow {
                Text(headings ? "智能" : number(item?.intelligence)).frame(width: 35, alignment: .trailing)
                Text(headings ? "t/s" : item?.speed.map { "~" + number($0) } ?? "—")
                    .frame(width: 45, alignment: .trailing)
            }
            Text(headings ? "$/百万" : price).frame(width: 85, alignment: .trailing)
        }
        .font(.glass(headings || palette.usesGlass ? .captionStrong : .caption))
        .foregroundStyle(Color(nsColor: palette.usesGlass ? palette.ink : palette.secondary))
        .monospacedDigit().lineLimit(1).minimumScaleFactor(0.83)
    }
}

struct QuickResult: View {
    let entry: QuickEntry
    let focused, current, narrow: Bool
    let look: DesktopAppearance
    let source: String

    var body: some View {
        let p = look.palette
        HStack(spacing: 7) {
            if entry.reset {
                Image(systemName: "arrow.counterclockwise").frame(width: 18)
            } else if let provider = entry.option?.provider {
                ProviderMark(id: provider, size: 17, look: look)
            } else {
                Image(systemName: "cpu").frame(width: 18)
            }
            if let role = entry.role {
                Text("@" + role.id).foregroundStyle(Color(nsColor: p.accent)).layoutPriority(1)
            }
            Text(entry.title).font(.glass(focused ? .labelStrong : .label))
                .foregroundStyle(Color(nsColor: p.ink)).truncationMode(.tail)
            if !narrow, entry.role == nil {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 3) {
                        ForEach(entry.tags.prefix(2), id: \.self) { label in
                            Text(label).font(.glass(.caption)).padding(.horizontal, 5).frame(height: 19)
                                .background(Color(nsColor: p.control).opacity(0.72), in: Capsule())
                        }
                    }.fixedSize()
                    Color.clear.frame(width: 0, height: 0)
                }.layoutPriority(-1)
            }
            Spacer(minLength: 0)
            if !entry.reset && entry.option != nil {
                QuickMetrics(item: entry.info, headings: false, narrow: narrow,
                             roles: entry.role != nil, palette: p)
            }
            Image(systemName: "checkmark").font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Color(nsColor: p.success)).opacity(current ? 1 : 0)
        }
        .font(.glass(.label)).lineLimit(1)
        .foregroundStyle(Color(nsColor: p.secondary))
        .shadow(color: Color(nsColor: p.stock).opacity(p.usesGlass ? 0.85 : 0), radius: 1.5)
        .padding(.horizontal, 9).frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { if focused { GlassSelection(palette: p) } }
        .accessibilityElement(children: .combine)
        .accessibilityValue(current ? "当前模型，" + source : (focused ? "候选" : ""))
    }
}

/// A row owns one mouse down / up pair. Layout and focus changes do not
/// replace the view currently tracking the pointer.
final class CandidateRow: NSHostingView<QuickResult> {
    var choose: (() -> Void)?
    private var pressed = false

    override func hitTest(_ point: NSPoint) -> NSView? {
        super.hitTest(point) == nil ? nil : self
    }
    override func mouseDown(with event: NSEvent) { pressed = true }
    override func mouseUp(with event: NSEvent) {
        defer { pressed = false }
        if pressed, bounds.contains(convert(event.locationInWindow, from: nil)) { _ = activate() }
    }
    override func accessibilityPerformPress() -> Bool { activate() }

    private func activate() -> Bool {
        guard window != nil, let choose else { return false }
        choose()
        return true
    }
}

final class QuickResults: NSScrollView {
    private let content = Plane()
    private let emptyLabel = caption()
    private var headers = [(Int, NSTextField)]()
    private(set) var cells = [CandidateRow]()
    private var focus: String?

    init() {
        super.init(frame: .zero)
        drawsBackground = false
        hasVerticalScroller = true
        autohidesScrollers = true
        scrollerStyle = .overlay
        documentView = content
        content.install(emptyLabel)
    }
    required init?(coder: NSCoder) { nil }

    func show(_ rows: [QuickResult], placeholder: String, groups: Bool,
              look: DesktopAppearance, textShadow: NSShadow?, choose: @escaping (String) -> Void) {
        cells.forEach { $0.removeFromSuperview() }
        headers.forEach { $0.1.removeFromSuperview() }
        headers.removeAll()
        emptyLabel.shadow = textShadow
        emptyLabel.stringValue = placeholder
        emptyLabel.alignment = .center
        emptyLabel.textColor = look.palette.secondary
        emptyLabel.font = look.font(.label)
        emptyLabel.isHidden = !rows.isEmpty
        let recent = rows.prefix { $0.entry.recent }.count
        let all = rows.filter { !$0.entry.reset }.count - recent
        if groups {
            for (offset, title, count) in [(0, "最近使用", recent), (recent, "全部模型", all)] where count > 0 {
                let label = caption("\(title)  \(count)")
                label.font = look.font(.captionStrong)
                label.textColor = look.palette.secondary
                label.shadow = textShadow
                content.install(label)
                headers.append((offset, label))
            }
        }
        cells = rows.map { row in
            let cell = CandidateRow(rootView: row)
            cell.matchContainer()
            let id = row.entry.id
            cell.choose = { choose(id) }
            cell.setAccessibilityElement(true)
            cell.setAccessibilityRole(.button)
            let name = row.entry.role == nil ? row.entry.title : id
            cell.setAccessibilityLabel(row.entry.reset ? name : name + "，" + row.entry.selector)
            cell.setAccessibilitySelected(row.current)
            content.install(cell)
            return cell
        }
        focus = rows.first { $0.focused }?.entry.id
        needsLayout = true
        content.scroll(.zero)
    }

    func focus(_ value: String?, make: (QuickEntry) -> QuickResult) {
        let previous = focus
        focus = value
        for cell in cells {
            let entry = cell.rootView.entry
            if entry.id == previous || entry.id == value { cell.rootView = make(entry) }
            if entry.id == value { cell.scrollToVisible(cell.bounds) }
        }
    }

    override func layout() {
        super.layout()
        let width = contentSize.width
        var y: CGFloat = 3
        for (i, cell) in cells.enumerated() {
            if let heading = headers.first(where: { $0.0 == i })?.1 {
                heading.place(18, y + 5, width - 27, 18)
                y += 27
            }
            cell.place(8, y, width - 16, 33)
            y += 34
        }
        content.place(0, 0, width, max(contentSize.height, y + 4))
        emptyLabel.place(8, max(0, contentSize.height / 2 - 11), width - 16, 22)
    }
}
