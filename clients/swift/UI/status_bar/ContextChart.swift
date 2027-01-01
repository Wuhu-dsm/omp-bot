import OmpClient
import SwiftUI

/// Hover temporarily previews another category without losing the user's pinned choice.
struct ContextSelection {
    private(set) var pin: Int?
    private var hover: Int?
    var index: Int? { hover ?? pin }

    mutating func toggle(_ value: Int) { pin = pin == value ? nil : value }
    mutating func track(_ value: Int, inside: Bool) {
        if inside { hover = value }
        else if hover == value { hover = nil }
    }

    func includes(_ cell: ContextMap.Cell) -> Bool {
        index.map { cell.covered.contains($0) } ?? true
    }
}

private struct ContextColors {
    let palette: Palette

    private static func rgb(_ value: Int) -> Color {
        Color(.sRGB, red: Double(value >> 16) / 255, green: Double(value >> 8 & 255) / 255,
              blue: Double(value & 255) / 255)
    }

    var accent: Color { Self.rgb(palette.dark ? 0x7b9ff0 : 0x6289dc) }
    var track: Color { Self.rgb(palette.dark ? 0x414349 : 0xe6e7eb) }
    var reserve: Color { Self.rgb(palette.dark ? 0x626873 : 0xbcc2cb) }

    private static let categories = [
        0x637bc4, 0x9eacdf, 0x8cc1c1, 0x68a397, 0xa7ceb4, 0xd2a48c, 0xc08495, 0x977bb5, 0xc0a2cf, 0xe1bf80
    ].map(rgb)

    func swatch(_ index: Int) -> Color {
        switch index {
        case 10: reserve
        case 11: track
        case ContextMap.unassigned: Color(nsColor: palette.muted).opacity(0.55)
        default: Self.categories[index]
        }
    }
}

extension UsageReportView {
    var showsDetails: Bool {
        guard let report = meter.report, report.capacity > 0, report.used <= report.capacity else { return false }
        return report.used > 0 || report.total > 0 || report.missing > 0
    }

    var contextSize: NSSize {
        guard let report = meter.report, report.capacity > 0 else { return NSSize(width: 384, height: 164) }
        if report.used > report.capacity { return NSSize(width: 384, height: 196) }
        if !showsDetails { return NSSize(width: 384, height: 213) }
        switch expanded {
        case .distribution: return NSSize(width: 466, height: 628)
        case .accounting: return NSSize(width: 384, height: 463)
        case nil: return NSSize(width: 384, height: 335)
        }
    }

    var contextCard: some View {
        GeometryReader { geometry in
            let inset: CGFloat = geometry.size.width < 370 ? 15 : 20
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Text(title).font(.desktop(.title, size: 17)).accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 6)
                    close
                }
                .frame(height: 28).padding(.horizontal, inset).padding(.top, 17)
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        if let name = model?.title ?? meter.report?.model {
                            HStack(spacing: 7) {
                                if let model { ProviderMark(id: model.provider, size: 17, look: look) }
                                else { NianGaoSymbol(.model, look, size: 17) }
                                Text(name).lineLimit(1).truncationMode(.middle).help(name)
                            }
                            .font(.desktop(.labelStrong)).foregroundStyle(secondary)
                            .frame(height: 19).padding(.top, 14)
                        }
                        if let report = meter.report, report.capacity > 0 {
                            if report.used > report.capacity { overflow(report) }
                            else { summary(ContextMap(report)) }
                        } else if meter.report == nil, let model, model.context > 0 {
                            VStack(alignment: .leading, spacing: 7) {
                                Text("窗口容量 " + ContextMap.short(model.context) + " 词元").font(.desktop(.bodyStrong))
                                Text(footer).foregroundStyle(secondary)
                            }.padding(.top, 16)
                        } else {
                            Text(meter.report == nil ? "暂无用量报告" : "模型未提供窗口容量，暂时无法估计剩余空间。")
                                .font(.desktop(.body)).foregroundStyle(secondary)
                                .frame(maxWidth: .infinity, minHeight: model == nil ? 74 : 54)
                                .multilineTextAlignment(.center).help(footer)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, inset).padding(.bottom, 15)
                }
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
    }

    private func overflow(_ report: UsageReport) -> some View {
        let counts = "已用 \(report.used.formatted()) 词元，当前容量为 \(report.capacity.formatted())。"
        return VStack(alignment: .leading, spacing: 7) {
            Text("当前内容已超出窗口").font(.desktop(.bodyStrong))
            Text(counts + (report.threshold == nil ? "" : "下次请求前将压缩上下文。"))
                .foregroundStyle(secondary).fixedSize(horizontal: false, vertical: true)
        }.padding(.top, 18)
    }

    private func summary(_ map: ContextMap) -> some View {
        let report = map.report
        let gauge = ContextGauge(report: report, palette: palette)
        let tints = ContextColors(palette: palette)
        let accent = gauge.tight ? Color(nsColor: palette.warning) : tints.accent
        let detail = expanded == .accounting ? "累计用量包含多次请求，与当前窗口占用不同。" : "按上一轮估算，未计入草稿。"
        let cost = map.hasCost ? "约 " + report.costText : "—"
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 14) {
                Text(gauge.label).font(.desktop(.emphasis, size: 35)).tracking(-1.5)
                    .foregroundStyle(gauge.tight ? accent : Color(nsColor: palette.ink))
                VStack(alignment: .leading, spacing: 2) {
                    Text("已用 \(ContextMap.short(report.used)) / \(ContextMap.short(report.capacity))")
                        .font(.desktop(.bodyStrong))
                    Text(remaining(map)).font(.desktop(.label, size: 12.5))
                        .foregroundStyle(gauge.tight ? accent : secondary)
                }
                .lineLimit(1).minimumScaleFactor(0.85)
            }
            .frame(height: 41).padding(.top, 14)
            .help("已用 \(report.used.formatted()) / \(report.capacity.formatted()) 词元 · " + footer)
            ContextBar(fraction: gauge.fraction ?? 0, reserve: map.fractions[10], accent: accent,
                       colors: tints, motion: motion)
                .frame(height: 10).padding(.top, 17)
            if showsDetails {
                HStack(spacing: 16) {
                    key("已用", report.used, accent)
                    key("可用", map.free, tints.track)
                    key("预留", map.reserve, tints.reserve)
                }
                .font(.desktop(.caption)).foregroundStyle(secondary).lineLimit(1).minimumScaleFactor(0.8)
                .frame(height: 17).padding(.top, 11).padding(.bottom, 17)
                disclosure(.distribution, icon: .model)
                if expanded == .distribution {
                    ContextChart(map: map, palette: palette, motion: motion)
                        .padding(.top, 10).padding(.bottom, 8)
                        .modifier(DetailEntry(motion: motion))
                }
                disclosure(.accounting, icon: .activity, hint: cost)
                if expanded == .accounting { accounting(map).modifier(DetailEntry(motion: motion)) }
            }
            Text(showsDetails ? (meter.notice ?? detail) : "草稿尚未计入上下文。")
                .font(.desktop(.caption, size: 11.5))
                .foregroundStyle(showsDetails && meter.notice != nil ? Color(nsColor: palette.warning) : secondary)
                .frame(minHeight: 17).padding(.top, 9).padding(.leading, 9)
                .help(footer).accessibilityHint(footer)
        }
    }

    private func remaining(_ map: ContextMap) -> String {
        guard showsDetails else { return "首次回复后显示用量与分布" }
        let free = ContextMap.short(map.free)
        guard map.report.threshold != nil else { return "可用空间 \(free) 词元" }
        return map.free == 0 ? "已达到自动压缩阈值" : "距自动压缩还有 \(free) 词元"
    }

    private func key(_ label: String, _ amount: Int, _ color: Color) -> some View {
        HStack(spacing: 5) {
            RoundedRectangle(cornerRadius: 3).fill(color).frame(width: 9, height: 9)
            Text(label + " " + ContextMap.short(amount))
        }
        .help("\(label) \(amount.formatted()) 词元")
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(label) \(amount.formatted()) 词元")
    }

    private func disclosure(_ part: ContextDetail, icon: NianGaoIcon, hint: String? = nil) -> some View {
        let open = expanded == part
        return Button { toggle(part) } label: {
            HStack(spacing: 10) {
                NianGaoSymbol(icon, look, size: 19).foregroundStyle(secondary)
                Text(part.rawValue).font(.desktop(.body))
                Spacer(minLength: 2)
                if let hint { Text(hint).foregroundStyle(secondary) }
                NianGaoSymbol(.down, look, size: 15).foregroundStyle(secondary)
                    .scaleEffect(x: 1, y: open ? -1 : 1)
            }
            .lineLimit(1).padding(.horizontal, 10).frame(height: 44)
            .background {
                if open { RoundedRectangle(cornerRadius: 12).fill(Color(nsColor: palette.hover)) }
            }
        }
        .buttonPointer()
        .accessibilityValue(open ? "已展开" : "已收起")
    }

    private func accounting(_ map: ContextMap) -> some View {
        let rows = map.metrics
        return VStack(spacing: 0) {
            ForEach([2, 3, 4, 1], id: \.self) { index in
                HStack {
                    Text(rows[index].0).foregroundStyle(secondary)
                    Spacer(minLength: 6)
                    Text(rows[index].1 + (index == 1 && map.report.total > 0 ? " 词元" : ""))
                }
                .lineLimit(1).minimumScaleFactor(0.8).frame(height: 27)
                .accessibilityElement(children: .combine)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .help("缓存读取 \(map.report.cacheRead.formatted()) / 输入 \(map.report.prompt.formatted())")
    }
}

private struct DetailEntry: ViewModifier {
    let motion: Bool
    private var shown = State(initialValue: false)

    func body(content: Content) -> some View {
        content.opacity(shown.wrappedValue || !motion ? 1 : 0)
            .animation(motion ? .timingCurve(0.2, 0.79, 0.22, 1, duration: 0.24) : nil, value: shown.wrappedValue)
            .onAppear { shown.wrappedValue = true }
    }
}

private struct ContextBar: View {
    let fraction, reserve: Double
    let accent: Color
    let colors: ContextColors
    let motion: Bool
    private var filled = State(initialValue: false)

    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .trailing) {
                colors.track
                Canvas { context, size in
                    var strokes = Path()
                    for x in stride(from: 0, through: size.width + size.height, by: 4 * sqrt(2.0)) {
                        strokes.move(to: CGPoint(x: x, y: 0))
                        strokes.addLine(to: CGPoint(x: x - size.height, y: size.height))
                    }
                    context.stroke(strokes, with: .color(colors.reserve), lineWidth: 2)
                }
                .frame(width: geometry.size.width * reserve)
                .overlay(alignment: .leading) { Color(nsColor: colors.palette.stock).frame(width: 1) }
                .clipped()
            }
            .overlay(alignment: .leading) {
                Capsule().fill(accent)
                    .frame(width: geometry.size.width * fraction)
                    .scaleEffect(x: filled.wrappedValue || !motion ? 1 : 0.07, y: 1, anchor: .leading)
                    .animation(motion ? .timingCurve(0.2, 0.79, 0.22, 1, duration: 0.49) : nil, value: filled.wrappedValue)
            }
            .clipShape(Capsule())
        }
        .onAppear { filled.wrappedValue = true }
        .accessibilityHidden(true)
    }
}

struct ContextChart: View {
    let map: ContextMap
    let palette: Palette
    let motion: Bool
    private var current = State(initialValue: ContextSelection())
    private var selection: ContextSelection {
        get { current.wrappedValue }
        nonmutating set { current.wrappedValue = newValue }
    }
    private var secondary: Color { Color(nsColor: palette.secondary) }
    private var colors: ContextColors { ContextColors(palette: palette) }

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            let compact = width < 396
            let gap: CGFloat = compact ? 6 : 14
            let legend = (width * (compact ? 0.55 : 0.48)).rounded()
            let side = max(0, min(206, width - legend - gap))
            HStack(spacing: gap) {
                VStack(spacing: 10) {
                    grid(side)
                    caption
                }
                .frame(maxWidth: .infinity)
                VStack(spacing: 0) {
                    ForEach(ContextMap.labels.indices, id: \.self) { i in
                        category(i, compact: compact)
                    }
                }.frame(width: legend)
            }
        }
        .frame(height: 276)
    }

    private func grid(_ side: CGFloat) -> some View {
        let gap: CGFloat = side < 130 ? 1.5 : 2.5
        let width = max(1, (side - 15 * gap) / 16)
        return Grid(horizontalSpacing: gap, verticalSpacing: gap) {
            ForEach(0..<16, id: \.self) { row in
                GridRow {
                    ForEach(0..<16, id: \.self) { col in
                        cell(map.cells[16 * row + col]).frame(width: width, height: width)
                    }
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .buttonPointer()
        .accessibilityLabel("上下文分布，16 行 16 列")
        .accessibilityValue(map.caption(selection.index).0)
    }

    private func cell(_ cell: ContextMap.Cell) -> some View {
        let shape = RoundedRectangle(cornerRadius: 2.4)
        let opacity = selection.includes(cell) ? 1.0 : 0.28
        let categories = cell.covered.map { $0 == ContextMap.unassigned ? "未细分" : ContextMap.labels[$0] }
        return shape.fill(colors.swatch(cell.owner))
            .overlay {
                if palette.highContrast, selection.index != nil, selection.includes(cell) {
                    shape.strokeBorder(secondary, lineWidth: 1)
                }
            }
            .opacity(opacity)
            .animation(motion ? DesktopMotion.hover : nil, value: opacity)
            .help("\(categories.joined(separator: " · ")) · \(cell.lower.formatted()) 至 \(cell.upper.formatted())")
            .onHover { selection.track(cell.owner, inside: $0) }
            .onTapGesture { selection.toggle(cell.owner) }
    }

    private var caption: some View {
        let (key, hint) = map.caption(selection.index)
        let label = selection.index == nil ? "按上一轮估算，未计入草稿。" : key + " 词元"
        return Text(label).font(.desktop(.micro)).foregroundStyle(secondary)
            .multilineTextAlignment(.center).frame(height: 32, alignment: .top)
            .help(hint)
    }

    private func category(_ i: Int, compact: Bool) -> some View {
        let amount = map.amounts[i]
        let pinned = selection.pin == i
        let selected = selection.index == i
        let shape = RoundedRectangle(cornerRadius: 3)
        return Button { selection.toggle(i) } label: {
            HStack(spacing: compact ? 4 : 7) {
                shape.fill(colors.swatch(i)).frame(width: 9, height: 9)
                    .overlay { if pinned { shape.inset(by: -2).stroke(secondary, lineWidth: 1) } }
                Text(ContextMap.labels[i])
                Spacer(minLength: 0)
                Text(amount.map(ContextMap.short) ?? "—").font(.desktop(.captionStrong))
                    .foregroundStyle(secondary).layoutPriority(1)
            }
            .font(.desktop(.caption, size: compact ? 11 : 11.8)).lineLimit(1).minimumScaleFactor(0.78)
            .frame(height: 23).padding(.horizontal, compact ? 3 : 6)
            .background {
                if selected { RoundedRectangle(cornerRadius: 8).fill(Color(nsColor: palette.hover)) }
            }
        }
        .buttonStyle(DesktopPress(motion: motion, radius: 8, palette: palette))
        .accessibilityAddTraits(pinned ? .isSelected : [])
        .disabled(amount == nil)
        .onHover { selection.track(i, inside: amount != nil && $0) }
        .help(map.caption(i).0 + " · " + (amount.map(map.share) ?? "—"))
    }
}
