import SwiftUI
import OmpClient

/// Draw the SDK's points. A chart point can cover several routes, but a click
/// may only browse a route currently offered by the surrounding list.
struct ModelFrontier: View {
    let page: ModelCenter
    let selected: String?
    let palette: Palette
    var compact = false
    var selectors: Set<String>?
    var visible: Set<String>?
    var motion = false
    var onSelect: ((String) -> Void)?

    private var hover = State(initialValue: String?.none)

    private struct Dot: Identifiable {
        let point: ModelCenter.Point
        let model: ModelCenter.Item
        let current, assigned: Bool
        var id: String { point.id }
        var title: String {
            let price = point.price.formatted(.number.precision(.fractionLength(0...3)))
            return "\(model.title) · \(point.intelligence.formatted()) · $\(price)/M"
        }
    }

    private var dots: [Dot] {
        let models = Dictionary(uniqueKeysWithValues: page.items.map { ($0.selector, $0) })
        let assigned = Set(page.roles.compactMap(\.selector))
        return page.points.compactMap { point in
            guard point.price > 0 else { return nil }
            let routes = point.routes.filter { selectors?.contains($0) != false }
            let current = routes.first { $0 == selected }
            let target = routes.first { visible?.contains($0) != false }
            guard let route = current ?? target ?? routes.first, let model = models[route] else { return nil }
            return Dot(point: point, model: model, current: current != nil, assigned: !assigned.isDisjoint(with: routes))
        }
    }

    var body: some View {
        let points = dots
        VStack(spacing: 3) {
            HStack {
                Text("智能")
                Spacer()
                Text("$/M")
            }
            if points.isEmpty {
                Text("暂无完整的价格和智能评分")
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                GeometryReader { box in
                    let chart = Plot(points: points, size: box.size)
                    ZStack(alignment: .topLeading) {
                        Canvas { context, _ in chart.axes(&context, palette: palette) }
                        ForEach(points) { dot in
                            Button { onSelect?(dot.model.selector) } label: {
                                mark(dot)
                            }
                            .buttonStyle(.plain).buttonPointer()
                            .disabled(onSelect == nil || visible?.contains(dot.model.selector) == false)
                            .onHover { inside in
                                if inside { hover.wrappedValue = dot.id }
                                else if hover.wrappedValue == dot.id { hover.wrappedValue = nil }
                            }
                            .accessibilityLabel(dot.title)
                            .accessibilityAddTraits(dot.current ? .isSelected : [])
                            .help(dot.title)
                            .position(chart.position(dot))
                            .zIndex(dot.current ? 1 : 0)
                        }
                    }
                }
                if !compact {
                    HStack(spacing: 10) {
                        key("当前候选", palette.accent)
                        key("已分配", palette.success)
                        key("其他", palette.muted)
                    }
                    .padding(.top, 5)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .font(.desktop(.micro))
        .foregroundStyle(Color(nsColor: palette.secondary))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("每百万词元价格与智能评分")
    }

    private func key(_ title: String, _ color: NSColor) -> some View {
        HStack(spacing: 5) {
            Circle().fill(Color(nsColor: color)).frame(width: 7, height: 7)
            Text(title)
        }.lineLimit(1)
    }

    private func mark(_ dot: Dot) -> some View {
        let color = Color(nsColor: dot.current ? palette.accent : dot.assigned ? palette.success : palette.muted)
        let size: CGFloat = dot.current ? 11 : 8.5
        return Circle().fill(color).frame(width: size, height: size)
            .scaleEffect(hover.wrappedValue == dot.id ? 1.35 : 1)
            .animation(motion ? DesktopMotion.hover : nil, value: hover.wrappedValue)
            .frame(width: 17, height: 17)
            .background(dot.current ? color.opacity(0.2) : .clear, in: Circle())
            .overlay {
                if dot.current && palette.highContrast {
                    Circle().strokeBorder(Color(nsColor: palette.ink), lineWidth: DesktopStroke.contrast)
                }
            }
            .contentShape(Circle())
    }

    private struct Plot {
        let points: [Dot]
        let grid: CGRect
        let low, high, bottom, top: Double

        init(points: [Dot], size: CGSize) {
            self.points = points
            grid = CGRect(x: 20, y: 11, width: max(1, size.width - 33), height: max(1, size.height - 32))
            let costs = points.map { log10($0.point.price) }
            let scores = points.map(\.point.intelligence)
            low = min(-0.5, costs.min() ?? 0) - 0.16
            high = max(1.08, costs.max() ?? 0) + 0.18
            bottom = max(0, min(36, scores.min() ?? 0) - 4)
            top = max(62, scores.max() ?? 0) + 3
        }

        private func x(_ cost: Double) -> CGFloat {
            grid.minX + (log10(cost) - low) / (high - low) * grid.width
        }
        private func y(_ score: Double) -> CGFloat {
            grid.maxY - (score - bottom) / (top - bottom) * grid.height
        }
        func position(_ dot: Dot) -> CGPoint {
            CGPoint(x: x(dot.point.price), y: y(dot.point.intelligence))
        }

        func axes(_ context: inout GraphicsContext, palette: Palette) {
            let label = Color(nsColor: palette.secondary)
            let font = Font.desktop(.micro, size: 9.5)
            var gridlines = Path()
            for tick in [0.1, 1, 10, 100] where x(tick) > grid.minX + 7 && x(tick) < grid.maxX - 1 {
                gridlines.move(to: CGPoint(x: x(tick), y: grid.minY))
                gridlines.addLine(to: CGPoint(x: x(tick), y: grid.maxY))
                context.draw(Text("$" + tick.formatted()).font(font).foregroundColor(label),
                             at: CGPoint(x: x(tick), y: grid.maxY + 6), anchor: .top)
            }
            for tick: Double in [20, 40, 50, 60] where y(tick) >= grid.minY && y(tick) <= grid.maxY {
                gridlines.move(to: CGPoint(x: grid.minX, y: y(tick)))
                gridlines.addLine(to: CGPoint(x: grid.maxX, y: y(tick)))
                context.draw(Text(tick.formatted()).font(font).foregroundColor(label),
                             at: CGPoint(x: grid.minX - 5, y: y(tick)), anchor: .trailing)
            }
            context.stroke(gridlines, with: .color(Color(nsColor: palette.line)),
                           style: StrokeStyle(lineWidth: 0.8, dash: [2, 2]))
            // Outline the upper left edge of the plotted coordinates.
            let locations = points.map(position).sorted { ($0.x, $0.y) < ($1.x, $1.y) }
            var edge = Path()
            for point in locations where point.y < (edge.currentPoint?.y ?? .infinity) {
                if edge.isEmpty { edge.move(to: point) }
                else { edge.addLine(to: point) }
            }
            context.stroke(edge, with: .color(Color(nsColor: palette.muted)), lineWidth: 1)
        }
    }
}
