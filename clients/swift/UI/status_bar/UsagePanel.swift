import SwiftUI
import OmpClient

@MainActor
final class UsageState: ObservableObject {
    enum Section: String, CaseIterable { case overview = "概览", model = "模型明细", context = "上下文" }
    @Published var report: UsageReport?
    @Published var prediction: PredictionUsage?
    @Published private(set) var dashboard: UsageDashboard?
    @Published private(set) var loading = false
    @Published private(set) var failed = false
    var fetch: ((Bool) async throws -> UsageDashboard)?
    private var request: Task<Void, Never>?

    func load(refresh: Bool = false) {
        guard isPresented, section != .context, !loading, let fetch else { return }
        loading = true
        failed = false
        request = Task { [weak self] in
            do {
                let next = try await fetch(refresh)
                guard let self, !Task.isCancelled else { return }
                dashboard = next
            } catch {
                guard !Task.isCancelled else { return }
                self?.dashboard = nil
                self?.failed = true
            }
            self?.loading = false
        }
    }

    func refresh() {
        guard isPresented, !loading, section != .context else { return }
        onRefresh?()
        load(refresh: true)
    }

    func dismiss() {
        request?.cancel()
        request = nil
        loading = false
        failed = false
        dashboard = nil
    }

    func account(_ value: PredictionUsage) {
        prediction = prediction?.adding(value) ?? value
    }
    @Published var section = Section.overview
    var isPresented = false
    var onRefresh: (() -> Void)?
    var onContext: (() -> Void)?
    var notice: String? {
        guard let report else { return "暂无用量报告" }
        if report.missing > 0 { return "有 \(report.missing) 次请求未报告用量，统计不完整" }
        if report.total == 0 { return "未收到用量报告，仅显示上下文估算" }
        return nil
    }
}

struct ContextMap {
    static let labels = [
        "系统提示", "指令文件", "技能", "内置工具", "自定义工具", "用户与开发者消息", "助手回复",
        "助手思考", "工具调用", "工具输出", "自动压缩预留", "可用空间"
    ]
    // The legend lists reserve before free. Occupancy grows into free space first.
    static let unassigned = 12
    static let track = Array(0..<10) + [unassigned, 11, 10]
    static let hints = [
        "系统指令与会话环境", "项目约定与目录规则", "本轮可用的技能说明", "读取、搜索、编辑与命令定义",
        "自定义工具定义", "本轮问题及补充说明", "对话中可见的回答", "模型报告的思考用量",
        "工具名称与调用参数", "工具返回的结果", "留给自动压缩的窗口空间", "达到阈值前可使用的 Token"
    ]

    struct Cell {
        let owner: Int
        let covered: [Int]
        let lower, upper: Int
    }

    let report: UsageReport
    let free, reserve: Int
    let amounts: [Int?]
    let fractions: [Double]
    let cells: [Cell]
    private let unresolved: Int

    // Both the compact gauge and the expanded report use the SDK's free space.
    // Older reports have only the threshold and the window size.
    static func space(_ report: UsageReport) -> (free: Int, reserve: Int, tokens: [Int]?) {
        if let detail = report.context, detail.tokens.count == 10 { return (detail.free, detail.reserve, detail.tokens) }
        let limit = max(1, report.capacity), used = min(limit, report.used)
        let threshold = report.threshold ?? limit
        return (max(0, threshold - used), min(limit - used, max(0, limit - threshold)), nil)
    }

    init(_ report: UsageReport) {
        self.report = report
        let limit = max(1, report.capacity)
        let detail = Self.space(report)
        free = detail.free
        reserve = detail.reserve
        var counts = Array<Int?>(repeating: nil, count: 10)
        if let tokens = detail.tokens {
            counts = tokens.map(Optional.some)
        } else if report.categories.count == 6 {
            // Earlier reports had no split for tools or messages. Keep unknown spans neutral.
            let c = report.categories
            counts[0] = c[0] + c[2]
            counts[1] = c[3]
            counts[2] = c[4]
            if c[1] == 0 { counts[3] = 0; counts[4] = 0 }
            if c[5] == 0 { for i in 5...9 { counts[i] = 0 } }
        }
        let known = counts.compactMap { $0 }.reduce(0, +)
        unresolved = max(0, report.used - known)
        amounts = counts + [reserve, free]
        let weights = amounts.map { $0 ?? 0 } + [unresolved]
        fractions = weights.map { Double($0) / Double(limit) }
        let size = Double(limit) / 256
        cells = (0..<256).map { i in
            let lower = Double(i) * size, upper = lower + size
            var offset = 0.0, best = 0.0, owner = 0
            var covered = [Int]()
            for category in Self.track {
                let end = offset + Double(weights[category])
                let overlap = min(upper, end) - max(lower, offset)
                if overlap > 0 { covered.append(category) }
                if overlap > best { best = overlap; owner = category }
                offset = end
            }
            return Cell(owner: owner, covered: covered, lower: Int(floor(lower)), upper: Int(ceil(upper)))
        }
    }

    static func short(_ n: Int) -> String {
        if n < 1_000 { return String(n) }
        let millions = n >= 1_000_000
        let value = Double(n) / (millions ? 1_000_000 : 1_000)
        return decimal(value, places: millions ? 2 : 1) + (millions ? "M" : "k")
    }

    private static func decimal(_ value: Double, places: Int) -> String {
        let scale = places == 2 ? 100.0 : 10.0
        return ((value * scale).rounded() / scale).formatted(.number.locale(Locale(identifier: "zh_CN")).grouping(.never))
    }

    static func percent(_ ratio: Double) -> String {
        if ratio > 0 && ratio < 0.0005 { return "<0.1%" }
        return decimal(ratio * 100, places: 1) + "%"
    }

    func share(_ count: Int) -> String { Self.percent(Double(count) / Double(max(1, report.capacity))) }

    func active(_ index: Int) -> Bool { (amounts[index] ?? 0) > 0 }

    var hasCost: Bool { report.total > 0 && report.missing == 0 }

    var metrics: [(String, String)] {
        let reported = report.total > 0
        return [("总金额", hasCost ? String(format: "$%.3f", report.cost) : "—"),
                ("累计用量", reported ? report.total.formatted() : "—"),
                ("累计输入", reported ? report.prompt.formatted() : "—"),
                ("累计输出", reported ? report.output.formatted() : "—"),
                ("缓存命中率", reported ? report.cacheRate.map(Self.percent) ?? "—" : "—")]
    }

    func caption(_ index: Int?) -> (String, String) {
        guard let index else {
            let step = Int((Double(report.capacity) / 256).rounded())
            return ("已用上下文 · \(report.used.formatted())", "每格约 \(step.formatted()) Token")
        }
        if index == Self.unassigned { return ("未细分 · \(unresolved.formatted())", "早期报告仅提供工具和消息总量") }
        let key = Self.labels[index]
        guard let count = amounts[index] else { return ("\(key) · —", "早期报告未提供此项细分") }
        var hint = count == 0 ? "本轮未计入" : Self.hints[index]
        if index == 10 { hint = report.threshold.map { "达到 \(share($0)) 时开始自动压缩" } ?? "未启用自动压缩" }
        if index == 11 && report.threshold == nil { hint = "剩余窗口空间" }
        return ("\(key) · \(count.formatted())", hint)
    }
}

struct ContextGauge: View {
    let report: UsageReport?
    let palette: Palette

    private var ratio: Double? {
        guard let report, report.capacity > 0 else { return nil }
        return Double(report.used) / Double(report.capacity)
    }
    var fraction: Double? { ratio.map { min(1, $0) } }
    var label: String { ratio.map { "\(Int(($0 * 100).rounded()))%" } ?? "未知" }
    var atLimit: Bool {
        guard let report, let threshold = report.threshold else { return false }
        return report.used >= threshold
    }
    var tight: Bool {
        guard let report, report.capacity > 0 else { return false }
        return atLimit || Double(ContextMap.space(report).free) < Double(report.capacity) * 0.1
    }

    var body: some View {
        let ink = Color(nsColor: palette.ink)
        ZStack {
            Circle().stroke(ink.opacity(palette.highContrast ? 0.5 : 0.22), lineWidth: 1.5)
            if let fraction, fraction > 0 {
                Circle().trim(from: 0, to: fraction)
                    .stroke(tight ? Color(nsColor: palette.warning) : ink, style: StrokeStyle(lineWidth: 1.5, lineCap: .round))
                    .rotationEffect(.degrees(-90))
            }
        }
        .frame(width: 12, height: 12).frame(width: 16, height: 16)
        .accessibilityHidden(true)
    }
}

struct UsageRing: View {
    struct Held { let report: UsageReport? }

    @ObservedObject var meter: UsageState
    let palette: Palette
    var motion = true
    var showTitle = true
    var held: Held?
    var body: some View {
        let report = if let held { held.report } else { meter.report }
        let gauge = ContextGauge(report: report, palette: palette)
        let value = report == nil ? "暂无报告" : gauge.fraction == nil ? "容量未知" : "已用 " + gauge.label
        Button { if held == nil { meter.onContext?() } } label: {
            HStack(spacing: 6) {
                gauge
                if showTitle { Text(gauge.label).font(.desktop(.label, size: 12.5)).monospacedDigit().fixedSize() }
            }
            .padding(.horizontal, showTitle ? 9 : 0).frame(minWidth: 32, minHeight: 32)
        }
        .buttonStyle(DesktopPress(motion: motion, radius: 15, palette: palette))
        .focusable(false)
        .accessibilityLabel("查看上下文").accessibilityValue(value).help("上下文 · " + value)
    }
}

enum ContextDetail: String {
    case distribution = "上下文分布"
    case accounting = "本会话用量"
}

final class UsageOverlay: DesktopOverlay {
    let surface: Panel
    private(set) lazy var host = NSHostingView(rootView: content())
    private weak var anchor: NSView?
    private let theme: DesktopAppearance
    private let meter: UsageState
    private(set) var anchored = false
    private(set) var expanded: ContextDetail?
    var onDismiss: (() -> Void)?

    init(_ theme: DesktopAppearance, meter: UsageState, anchor: NSView?) {
        self.theme = theme
        self.meter = meter
        self.anchor = anchor
        surface = Panel(theme, meter.section == .context ? .tool : .dialog)
        super.init(frame: .zero)
        wantsLayer = true
        host.matchContainer()
        surface.install(host)
        install(surface)
        apply()
        if theme.animatesControls && meter.section != .context {
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.duration = DesktopMotion.enterDuration
            fade.fromValue = 0
            fade.toValue = 1
            layer?.add(fade, forKey: "entry")
        }
    }

    required init?(coder: NSCoder) { nil }

    private func content() -> UsageReportView {
        let menu = meter.section == .context ? (anchor?.window?.contentView as? Workspace)?.completions.modelsMenu : nil
        // A session can have switched models since the last measured reply.
        let model = menu?.option(meter.report?.model ?? menu?.once?.model ?? menu?.sessionModel)
        return UsageReportView(meter: meter, look: theme, palette: theme.palette, dark: theme.isDark,
                               motion: theme.animatesControls, model: model, expanded: expanded,
                               toggle: { [weak self] in self?.toggle($0) },
                               dismiss: { [weak self] in self?.onDismiss?() })
    }

    func apply() {
        surface.apply()
        host.rootView = content()
        needsLayout = true
    }

    func reportChanged() {
        guard meter.section == .context else { return }
        if !host.rootView.showsDetails { expanded = nil }
        host.rootView = content()
        needsLayout = true
    }

    func toggle(_ part: ContextDetail) {
        guard meter.section == .context, host.rootView.showsDetails else { return }
        expanded = expanded == part ? nil : part
        host.rootView = content()
        needsLayout = true
    }

    override func layout() {
        super.layout()
        let context = meter.section == .context
        let ideal = context ? host.rootView.contextSize : NSSize(width: 960, height: 648)
        let width = min(ideal.width, max(0, bounds.width - 32))
        let height = min(ideal.height, max(0, bounds.height - 88))
        var rect = NSRect(x: bounds.midX - width / 2, y: bounds.midY - height / 2, width: width, height: height)
        var fromBelow = true
        anchored = false
        if context {
            surface.present(bounds.height <= 500 ? .compactTool : .tool)
            if let workspace = superview as? Workspace, let anchor, !anchor.isHiddenOrHasHiddenAncestor {
                let editor = anchor.convert(anchor.bounds, to: self)
                if bounds.contains(editor) {
                    rect = self.anchored(ideal, for: .context, in: workspace)
                    fromBelow = rect.midY < editor.midY
                    anchored = !rect.intersects(editor)
                }
            }
        }
        layer?.backgroundColor = context ? nil : theme.palette.scrim.cgColor
        let entering = context && surface.frame.isEmpty
        surface.place(rect.minX, rect.minY, rect.width, rect.height)
        host.frame = surface.bounds
        if entering { surface.reveal(fromBelow: fromBelow, origin: 0.78) }
    }

    override func mouseDown(with event: NSEvent) {
        if !surface.frame.contains(convert(event.locationInWindow, from: nil)) { onDismiss?() }
    }
}

struct UsageReportView: View {
    @ObservedObject var meter: UsageState
    let look: DesktopAppearance
    let palette: Palette
    let dark, motion: Bool
    let model: ModelOption?
    let expanded: ContextDetail?
    let toggle: (ContextDetail) -> Void
    let dismiss: () -> Void
    private var context: Bool { meter.section == .context }
    var title: String { context ? "上下文" : "模型用量" }
    var secondary: Color { Color(nsColor: palette.secondary) }
    private var rule: some View { Color(nsColor: palette.line).opacity(0.65).frame(height: DesktopStroke.separator) }

    var footer: String {
        if context, let report = meter.report {
            let threshold = report.threshold.map { ContextMap.percent(Double($0) / Double(max(1, report.capacity))) } ?? "未启用"
            if let warning = meter.notice { return warning }
            return "自动压缩阈值 \(threshold) · 缓存读取已计入输入"
        }
        if context { return "尚无已完成的会话用量。" }
        if meter.failed { return "用量暂时无法更新" }
        if meter.dashboard?.partial == true { return "部分请求未上报用量，统计不完整。" }
        return meter.section == .model ? "缓存命中已计入输入。" : ""
    }

    var close: some View {
        Button(action: dismiss) { NianGaoSymbol(.close, look, size: 18).foregroundStyle(secondary) }
            .buttonStyle(DesktopButtonStyle(palette: palette, motion: motion, kind: .close))
            .help("关闭").accessibilityLabel("关闭" + title)
    }

    var body: some View {
        Group {
            if context { contextCard }
            else { overview }
        }
        .font(.desktop(.label)).monospacedDigit()
        .foregroundStyle(Color(nsColor: palette.ink))
        .buttonStyle(DesktopPress(motion: motion, palette: palette))
        .environment(\.colorScheme, dark ? .dark : .light)
    }

    private var overview: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                NianGaoSymbol(.gauge, look, size: 20)
                Text(title).fixedSize()
                Spacer(minLength: 4)
                close
            }
            .font(.desktop(.panelTitle)).padding(.horizontal, DesktopMetrics.infoInset).frame(height: 49)
            rule
            GeometryReader { geometry in
                ScrollView {
                    UsageOverview(meter: meter, palette: palette, motion: motion, width: geometry.size.width)
                        .padding(.horizontal, 20).padding(.vertical, 16)
                }
            }
            rule
            HStack {
                if !footer.isEmpty { Text(footer).font(.desktop(.caption)).foregroundStyle(secondary).lineLimit(2) }
                Spacer(minLength: 6)
                Button("关闭", action: dismiss)
                    .buttonStyle(DesktopButtonStyle(palette: palette, motion: motion, kind: .secondary))
            }.padding(.horizontal, 16).frame(height: 50)
        }
    }
}

extension UsageReport {
    var prompt: Int { input + cacheRead + cacheWrite }
    var costText: String { "$" + cost.formatted(.number.precision(.fractionLength(0...6))) }
    var hitRate: String { cacheRate?.formatted(.percent.precision(.fractionLength(1))) ?? "—" }
}
