import SwiftUI
import OmpClient

struct UsageTrend: View {
    let report: UsageDashboard
    let palette: Palette

    var body: some View {
        Canvas { ctx, size in
            let values = report.days.suffix(30).map { report.hasPricing ? $0.cost : Double($0.requests) }
            let peak = values.max() ?? 0
            let step = size.width / 30
            guard step > 1 else { return }
            for (i, value) in values.enumerated() {
                let h = peak > 0 ? max(2, size.height * value / peak) : 2
                let rect = CGRect(x: CGFloat(i) * step, y: size.height - h, width: step * 0.73, height: h)
                ctx.fill(Path(roundedRect: rect, cornerRadius: 1), with: .color(Color(nsColor: palette.accent)
                    .opacity(value > 0 ? 0.86 : 0.42)))
            }
        }.accessibilityHidden(true)
    }
}

struct UsageActivity: View {
    let report: UsageDashboard
    let palette: Palette
    let width: CGFloat
    var pinnedDay: Int? = nil
    var selectDay: ((Int) -> Void)? = nil
    private var selection = State<Int?>(initialValue: nil)
    private var focus: Int? { selection.wrappedValue ?? pinnedDay }
    private var pitch: CGFloat { min(16, max(5, (width - 22) / 53)) }
    private var size: CGFloat { pitch - min(3, pitch * 0.19) }
    private var secondary: Color { Color(nsColor: palette.secondary) }
    private var summary: String { "活跃 \(report.activeDays) 天 · 最长连续 \(report.longestStreak) 天" }
    private var dateLabel: String {
        if let focus, report.days.indices.contains(focus) {
            let day = report.days[focus]
            return "\(day.day) · \(day.requests) 次请求" + (report.hasPricing ? " · " + UsageFigures.money(day.cost) : "")
        }
        guard let first = report.days.first, let last = report.days.last else { return "" }
        return first.day + " 至 " + last.day
    }

    private func tint(_ level: Int) -> Color {
        level == 0 ? Color(nsColor: palette.ink).opacity(0.065) :
            Color(nsColor: palette.accent).opacity(Double(level) * 0.24)
    }

    private func cell(_ i: Int) -> CGRect {
        CGRect(x: 22 + CGFloat(i / 7) * pitch, y: 19 + CGFloat(i % 7) * pitch, width: size, height: size)
    }

    func index(at p: CGPoint) -> Int? {
        guard p.x >= 22, p.y >= 19, p.y < 19 + 7 * pitch else { return nil }
        let i = Int((p.x - 22) / pitch) * 7 + Int((p.y - 19) / pitch)
        return report.days.indices.contains(i) && cell(i).contains(p) ? i : nil
    }

    private var calendar: some View {
        Canvas { ctx, _ in
            let fontSize = min(11, pitch + 1), labelColor = secondary
            func draw(_ label: String, _ x: CGFloat, _ y: CGFloat) {
                let text = Text(label).font(.desktop(.micro, size: fontSize)).foregroundColor(labelColor)
                ctx.draw(text, at: CGPoint(x: x, y: y), anchor: .leading)
            }
            for (row, name) in [(0, "一"), (2, "三"), (4, "五")] {
                draw(name, 0, cell(row).midY)
            }
            var last = "", right: CGFloat = 0
            for (i, day) in report.days.enumerated() {
                let rect = cell(i)
                if i % 7 == 0 {
                    let month = String(day.day.dropFirst(5).prefix(2))
                    if month != last && rect.minX >= right && rect.minX + 25 <= width &&
                        (i > 0 || report.days.dropFirst(7).first.map { String($0.day.dropFirst(5).prefix(2)) } == month) {
                        draw("\(Int(month) ?? 0)月", rect.minX, 6)
                        right = rect.minX + 26
                    }
                    last = month
                }
                let tile = Path(roundedRect: rect, cornerRadius: min(2.5, pitch / 5))
                ctx.fill(tile, with: .color(tint(day.level)))
                if focus == i { ctx.stroke(tile, with: .color(secondary), lineWidth: DesktopStroke.focus) }
            }
        }
        .frame(height: 19 + 7 * pitch)
        .contentShape(Rectangle())
        .buttonPointer(selectDay != nil)
        .onTapGesture { point in if let i = index(at: point) { selectDay?(i) } }
        .onContinuousHover { phase in
            if case .active(let point) = phase { selection.wrappedValue = index(at: point) } else { selection.wrappedValue = nil }
        }
        .accessibilityLabel("年度活动")
        .accessibilityValue(dateLabel + "，" + summary)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(selectDay == nil ? "活动" : "活动热力图").font(.desktop(.title))
                Spacer()
                if selectDay != nil, let first = report.days.first, let last = report.days.last {
                    Text(first.day + " 至 " + last.day).font(.desktop(.caption)).foregroundStyle(secondary)
                } else { Text(dateLabel).font(.desktop(.caption)).foregroundStyle(secondary) }
            }
            calendar
            HStack(spacing: 4) {
                Text(summary)
                Spacer()
                if selectDay != nil { Text(dateLabel).lineLimit(1).minimumScaleFactor(0.78); Spacer() }
                Text("少")
                ForEach(0...4, id: \.self) { level in
                    RoundedRectangle(cornerRadius: 2.5).fill(tint(level)).frame(width: 13, height: 13)
                }
                Text("多")
            }.foregroundStyle(secondary).font(.desktop(.caption))
        }
    }
}
