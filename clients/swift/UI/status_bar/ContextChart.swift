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

struct ContextChart: View {
    let report: UsageReport
    let map: ContextMap
    let palette: Palette
    let motion: Bool
    let compact: Bool
    var short = false
    @Environment(\.colorScheme) private var scheme
    private var current = State(initialValue: ContextSelection())
    private var selection: ContextSelection {
        get { current.wrappedValue }
        nonmutating set { current.wrappedValue = newValue }
    }

    private var ink: Color { Color(nsColor: palette.ink) }
    private var secondary: Color { Color(nsColor: palette.secondary) }
    private var muted: Color { Color(nsColor: palette.muted) }
    private var rule: some View { Color(nsColor: palette.line).opacity(0.65).frame(height: DesktopStroke.separator) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ViewThatFits(in: .horizontal) {
                HStack { occupancy; Spacer(); remaining }
                VStack(alignment: .leading, spacing: 4) { occupancy; remaining }
            }
            track.padding(.top, 10).padding(.bottom, 12)
            rule
            if compact {
                HStack(spacing: 12) { grid; caption.frame(maxWidth: .infinity) }.padding(.vertical, 12)
                legend.padding(.bottom, 10)
            } else {
                HStack(spacing: 24) {
                    VStack(spacing: 10) { grid; caption }.frame(width: 240)
                    legend
                }.padding(.vertical, 10)
            }
            rule
            HStack(alignment: .firstTextBaseline) {
                Text("本会话").font(.desktop(.title))
                Spacer()
                Text("截至上轮结束，不含草稿").font(.desktop(.caption)).foregroundStyle(muted)
            }.frame(minHeight: 20).padding(.top, 10)
            metrics.padding(.top, 10)
        }
        .font(.desktop(.label))
        .foregroundStyle(ink)
    }

    private var occupancy: some View {
        HStack(alignment: .firstTextBaseline, spacing: 9) {
            Text("已用 \(map.share(report.used))").font(.desktop(.emphasis))
            Text("\(ContextMap.short(report.used)) / \(ContextMap.short(report.capacity)) Token")
                .foregroundStyle(secondary)
        }
        .frame(minHeight: 22).fixedSize(horizontal: true, vertical: true)
        .help("\(report.used.formatted()) / \(report.capacity.formatted()) Token")
    }

    private var remaining: some View {
        Text("\(report.threshold == nil ? "可用空间" : "距自动压缩还可用") \(Text(ContextMap.short(map.free)).font(.desktop(.captionStrong)))")
            .foregroundStyle(secondary).font(.desktop(.caption)).fixedSize()
            .help("\(map.free.formatted()) Token")
    }

    private func swatch(_ index: Int) -> some View {
        let dark = scheme == .dark
        let colors = [
            0x778ba7, dark ? 0x40dc99 : 0x61711a, 0xb4a04f, 0x229cae, dark ? 0x56c6ea : 0x337772,
            0x528bf5, dark ? 0x56c6ea : 0x337772, 0xcf7dc6, 0xf2784b, dark ? 0xe5bf6f : 0x975e00
        ]
        return Group {
            if index == 10 {
                Canvas { context, size in
                    var strokes = Path()
                    let gap = 4 * sqrt(2.0)
                    for x in stride(from: 0, through: size.width + size.height, by: gap) {
                        strokes.move(to: CGPoint(x: x, y: 0))
                        strokes.addLine(to: CGPoint(x: x - size.height, y: size.height))
                    }
                    context.stroke(strokes, with: .color(ink.opacity(0.31)), lineWidth: 2)
                }.background(Color(nsColor: palette.hover))
            } else if index == 11 {
                ink.opacity(0.11)
            } else if index == ContextMap.unassigned {
                muted.opacity(0.55)
            } else {
                let rgb = colors[index]
                Color(.sRGB, red: Double(rgb >> 16) / 255, green: Double(rgb >> 8 & 255) / 255, blue: Double(rgb & 255) / 255)
            }
        }
    }

    private var track: some View {
        GeometryReader { geometry in
            HStack(spacing: 0) {
                ForEach(ContextMap.track, id: \.self) { i in
                    if map.fractions[i] > 0 {
                        swatch(i).frame(width: geometry.size.width * map.fractions[i])
                            .opacity(selection.index == nil || selection.index == i ? 1 : 0.22)
                            .onHover { selection.track(i, inside: $0) }
                            .onTapGesture { selection.toggle(i) }
                            .help(map.caption(i).0)
                    }
                }
            }
        }.frame(height: 6).clipShape(Capsule())
    }

    private var grid: some View {
        let gap: CGFloat = compact ? 2 : 3
        let width: CGFloat = compact ? (short ? 8 : 9) : 12
        return Grid(horizontalSpacing: gap, verticalSpacing: gap) {
            ForEach(0..<16, id: \.self) { row in
                GridRow {
                    ForEach(0..<16, id: \.self) { col in
                        cell(map.cells[16 * row + col]).frame(width: width, height: width)
                    }
                }
            }
        }
        .padding(1.5)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("上下文分布，16 行 16 列")
    }

    private func cell(_ cell: ContextMap.Cell) -> some View {
        let shape = RoundedRectangle(cornerRadius: 2.5)
        let lit = selection.index != nil && selection.includes(cell)
        let opacity = selection.index == nil ? (cell.covered.count == 1 ? 1.0 : 0.6) : (lit ? 1.0 : 0.22)
        let categories = cell.covered.map { $0 == ContextMap.unassigned ? "未细分" : ContextMap.labels[$0] }
        return swatch(cell.owner)
            .clipShape(shape)
            .overlay { if lit { shape.strokeBorder(secondary, lineWidth: 1) } }
            .opacity(opacity)
            .animation(motion ? DesktopMotion.hover : nil, value: opacity)
            .help("\(categories.joined(separator: " · ")) · \(cell.lower.formatted()) 至 \(cell.upper.formatted())")
            .onHover { selection.track(cell.owner, inside: $0) }
            .onTapGesture { selection.toggle(cell.owner) }
    }

    private var caption: some View {
        let (key, hint) = map.caption(selection.index)
        return VStack(spacing: 3) {
            Text(key).font(.desktop(.captionStrong))
            Text(hint).font(.desktop(.caption)).foregroundStyle(muted)
        }.multilineTextAlignment(.center).frame(minHeight: 41)
    }

    private var legend: some View {
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                Text("分类（估算）")
                Spacer()
                Text("Token").frame(width: 54, alignment: .trailing)
                Text("占窗口").frame(width: 48, alignment: .trailing)
            }
            .font(.desktop(.caption)).foregroundStyle(muted).frame(height: 26).padding(.horizontal, 4)
            ForEach(ContextMap.labels.indices, id: \.self) { i in
                if i == 10 { rule.padding(.vertical, 6) }
                category(i)
            }
        }
    }

    private func category(_ i: Int) -> some View {
        let amount = map.amounts[i]
        let active = map.active(i)
        let pinned = active && selection.pin == i
        let selected = active && (selection.index == i || pinned)
        let shape = RoundedRectangle(cornerRadius: 2.5)
        return Button { selection.toggle(i) } label: {
            HStack(spacing: 6) {
                swatch(i).opacity(active ? 1 : 0).frame(width: 9, height: 9).clipShape(shape)
                    .overlay { if pinned { shape.inset(by: -2).stroke(secondary, lineWidth: 1) } }
                Text(ContextMap.labels[i]).foregroundStyle(selected ? ink : secondary)
                Spacer(minLength: 0)
                Text(amount.map(ContextMap.short) ?? "—").frame(width: 54, alignment: .trailing)
                Text(amount.map(map.share) ?? "—").foregroundStyle(muted).frame(width: 48, alignment: .trailing)
            }
            .frame(minHeight: compact ? 27 : 25).padding(.horizontal, 4)
            .background {
                if selected { RoundedRectangle(cornerRadius: 5).fill(Color(nsColor: palette.hover)) }
            }
        }
        .buttonStyle(DesktopPress(motion: motion, radius: 5, palette: palette))
        .accessibilityAddTraits(pinned ? [.isSelected] : [])
        .disabled(!active)
        .onHover { selection.track(i, inside: active && $0) }
        .help(map.caption(i).0)
    }

    private var metrics: some View {
        let values = map.metrics
        let count = compact ? 3 : 5
        return LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: count), spacing: 10) {
            ForEach(values.indices, id: \.self) { i in
                VStack(alignment: .leading, spacing: 3) {
                    Text(values[i].0).font(.desktop(.caption)).foregroundStyle(secondary)
                    Text(values[i].1).font(.desktop(compact ? .bodyStrong : .panelTitle))
                }
                .lineLimit(1).minimumScaleFactor(0.72)
                .padding(.leading, i % count == 0 ? 0 : 14).frame(maxWidth: .infinity, alignment: .leading)
                .overlay(alignment: .leading) {
                    if i % count != 0 { Color(nsColor: palette.line).opacity(0.65).frame(width: DesktopStroke.separator) }
                }
                .help(i == 4 ? "缓存读取 \(report.cacheRead.formatted()) / 输入 \(report.prompt.formatted())" :
                      values[i].0 + " · " + values[i].1)
            }
        }
    }
}
