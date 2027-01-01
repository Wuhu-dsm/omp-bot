import SwiftUI
import OmpClient

struct QuickEntry: Identifiable {
    let model: String
    let title: String
    var option: ModelOption?
    var info: ModelCenter.Item?
    var role: ModelCenter.Role?
    var recent = false
    var overCapacity = false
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

/// A row owns one mouse down / up pair. Layout and focus changes do not
/// replace the view currently tracking the pointer.
final class CandidateRow: NSHostingView<QuickResult> {
    var choose: (() -> Void)? {
        didSet { if (choose == nil) != (oldValue == nil) { window?.invalidateCursorRects(for: self) } }
    }
    override func resetCursorRects() {
        super.resetCursorRects()
        if choose != nil { addCursorRect(visibleRect, cursor: .pointingHand) }
    }
    private var pressed = false

    override func hitTest(_ point: NSPoint) -> NSView? {
        super.hitTest(point) == nil ? nil : self
    }
    override func mouseDown(with event: NSEvent) {
        pressed = true
        alphaValue = 0.72
    }
    override func mouseDragged(with event: NSEvent) {
        if pressed { alphaValue = bounds.contains(convert(event.locationInWindow, from: nil)) ? 0.72 : 1 }
    }
    override func mouseUp(with event: NSEvent) {
        alphaValue = 1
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

private struct QuickMetrics: View {
    let item: ModelCenter.Item?
    let width: CGFloat
    let headings: Bool
    let palette: Palette

    var body: some View {
        if width >= 230 {
            HStack(spacing: width < 300 ? 4 : 8) {
                Text(headings ? "智能" : item?.intelligence?.formatted() ?? "")
                    .frame(width: width < 300 ? 28 : 34, alignment: .trailing)
                Text(headings ? "t/s" : item?.speed.map { "~" + $0.rounded().formatted() } ?? "")
                    .frame(width: width < 300 ? 30 : 37, alignment: .trailing)
            }
            .font(.desktop(.caption))
            .foregroundStyle(Color(nsColor: palette.secondary))
            .monospacedDigit().lineLimit(1).minimumScaleFactor(0.8)
        }
    }
}

private struct QuickHeading: View {
    let title: String
    let count: Int
    let metrics: Bool
    let palette: Palette

    var body: some View {
        GeometryReader { box in
            HStack(spacing: 8) {
                Text(title).font(.desktop(.captionStrong)).foregroundStyle(Color(nsColor: palette.secondary))
                Text(count.formatted()).font(.desktop(.micro)).foregroundStyle(Color(nsColor: palette.muted))
                Spacer(minLength: 0)
                if metrics {
                    QuickMetrics(item: nil, width: box.size.width, headings: true, palette: palette)
                    Color.clear.frame(width: 18, height: 1)
                }
            }
            .padding(.horizontal, box.size.width < 300 ? 7 : 10)
            .lineLimit(1)
            .frame(height: box.size.height)
        }
        .accessibilityElement(children: .combine)
    }
}

struct QuickResult: View {
    let entry: QuickEntry
    let focused, current: Bool
    let look: DesktopAppearance
    let source: String

    var body: some View {
        let p = look.palette
        GeometryReader { box in
            HStack(spacing: 8) {
                if entry.reset {
                    NianGaoSymbol(.replay, look, size: 17)
                } else if let provider = entry.option?.provider {
                    ProviderMark(id: provider, size: 17, look: look)
                }
                if let role = entry.role {
                    let title = ModelRoleName.label(role.id)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(entry.id + (title == role.id ? "" : "　" + title))
                            .font(.desktop(focused ? .bodyStrong : .body, size: 13.5))
                        Text(entry.option?.title ?? entry.title).font(.desktop(.caption))
                            .foregroundStyle(Color(nsColor: p.secondary))
                    }
                } else {
                    Text(entry.title)
                        .font(.desktop(focused ? .bodyStrong : .body, size: 13.5))
                        .truncationMode(.middle)
                    if entry.overCapacity {
                        Circle().fill(Color(nsColor: p.warning)).frame(width: 5, height: 5)
                    }
                }
                Spacer(minLength: 0)
                if !entry.reset && entry.role == nil {
                    QuickMetrics(item: entry.info, width: box.size.width, headings: false, palette: p)
                }
                ZStack {
                    if current {
                        Circle().fill(Color(nsColor: p.highContrast ? p.ink : p.accent)).frame(width: 17, height: 17)
                        NianGaoSymbol(.tick, look, size: 13).foregroundStyle(Color(nsColor: p.stock))
                    } else if focused && entry.role == nil {
                        Image(systemName: "return").font(.desktop(.label))
                            .foregroundStyle(Color(nsColor: p.secondary))
                    }
                }.frame(width: 18)
            }
            .lineLimit(1)
            .foregroundStyle(Color(nsColor: p.ink))
            .padding(.horizontal, box.size.width < 300 ? 7 : 10)
            .frame(height: box.size.height)
            .contentShape(Rectangle())
            .modifier(DesktopFeedback(motion: look.animatesControls, radius: DesktopMetrics.controlRadius, palette: p))
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(current ? .isSelected : [])
        .accessibilityValue(current ? "当前模型，" + source : (focused ? "候选" : ""))
    }
}

final class QuickResults: NSScrollView {
    private let content = Plane()
    private let marker = Plane()
    private let emptyLabel = caption()
    private var headers = [Int: NSHostingView<QuickHeading>]()
    private(set) var cells = [CandidateRow]()
    private var focus: String?
    private var short = false

    init() {
        super.init(frame: .zero)
        drawsBackground = false
        hasVerticalScroller = true
        autohidesScrollers = true
        scrollerStyle = .overlay
        documentView = content
        marker.wantsLayer = true
        marker.layer?.cornerRadius = DesktopMetrics.controlRadius
        marker.layer?.cornerCurve = .continuous
        marker.passesClicks = true
        marker.setAccessibilityElement(false)
        content.install(marker, emptyLabel)
    }
    required init?(coder: NSCoder) { nil }

    func show(_ rows: [QuickResult], placeholder: String, group: String,
              look: DesktopAppearance, choose: @escaping (String) -> Void) {
        cells.forEach { $0.removeFromSuperview() }
        headers.values.forEach { $0.removeFromSuperview() }
        headers.removeAll()
        marker.layer?.removeAllAnimations()
        let p = look.palette
        marker.layer?.backgroundColor = p.tile.cgColor
        marker.layer?.borderColor = p.ink.cgColor
        marker.layer?.borderWidth = p.highContrast ? DesktopStroke.contrast : 0
        emptyLabel.stringValue = placeholder
        emptyLabel.alignment = .center
        emptyLabel.textColor = p.secondary
        emptyLabel.font = look.font(.label)
        emptyLabel.isHidden = !rows.isEmpty
        let recent = rows.prefix { $0.entry.recent }.count
        let all = rows.filter { !$0.entry.reset }.count - recent
        for (offset, title, count) in [(0, "最近使用", recent), (recent, group, all)] where count > 0 {
            let label = NSHostingView(rootView: QuickHeading(title: title, count: count,
                metrics: offset == 0 && rows.first?.entry.role == nil, palette: p))
            label.matchContainer()
            content.install(label)
            headers[offset] = label
        }
        cells = rows.map { row in
            let cell = CandidateRow(rootView: row)
            cell.matchContainer()
            let id = row.entry.id
            cell.choose = { choose(id) }
            cell.setAccessibilityElement(true)
            cell.setAccessibilityRole(.button)
            let name = row.entry.role == nil ? row.entry.title : id
            let title = row.entry.reset ? name : name + "，" + row.entry.selector
            cell.toolTip = row.entry.overCapacity ? title + "，下次请求前将压缩上下文" : title
            cell.setAccessibilityLabel(cell.toolTip)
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
            if entry.id == value {
                cell.scrollToVisible(cell.bounds)
                moveMarker(to: cell.frame, animate: cell.rootView.look.animatesControls)
            }
        }
    }

    private func moveMarker(to frame: NSRect, animate: Bool) {
        let from = marker.layer?.presentation()?.frame.minY ?? marker.frame.minY
        marker.frame = frame
        marker.layer?.removeAnimation(forKey: "selection")
        guard animate, window?.isVisible == true, abs(from - frame.minY) < contentSize.height else { return }
        let move = CABasicAnimation(keyPath: "transform.translation.y")
        move.fromValue = from - frame.minY
        move.toValue = 0
        move.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.79, 0.22, 1)
        move.duration = DesktopMotion.selectionDuration
        marker.layer?.add(move, forKey: "selection")
    }

    var pageSize: Int { max(1, Int(contentSize.height / (short ? 35 : 39))) }

    func sizeRows(short: Bool) {
        guard self.short != short else { return }
        self.short = short
        needsLayout = true
    }

    override func layout() {
        super.layout()
        let width = contentSize.width
        var y: CGFloat = 0
        marker.isHidden = focus == nil
        for (i, cell) in cells.enumerated() {
            if let heading = headers[i] {
                let height: CGFloat = short ? 23 : i == 0 ? 28 : 33
                heading.place(0, y, width, height)
                y += height
            }
            let height: CGFloat = cell.rootView.entry.role != nil ? 51 : short ? 34 : 38
            cell.place(0, y, width, height)
            if cell.rootView.focused { marker.frame = cell.frame }
            y += height + 1
        }
        content.place(0, 0, width, max(contentSize.height, y))
        emptyLabel.place(8, max(0, contentSize.height / 2 - 11), width - 16, 22)
    }
}
