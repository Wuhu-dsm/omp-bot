import SwiftUI
import OmpClient

/// Points, routes, and prices come from the SDK. The plot only lays them out.
struct ModelFrontier: View {
    let page: ModelCenter
    let selected: String?
    let look: DesktopAppearance

    private var current: ModelCenter.Point? {
        page.points.first { $0.selector == selected || $0.routes.contains(selected ?? "") }
    }

    private func label(_ point: ModelCenter.Point) -> String {
        page.items.first { $0.selector == point.selector }?.title ?? point.selector
    }

    private func number(_ n: Double) -> String {
        n.formatted(.number.precision(.fractionLength(0...3)))
    }

    var body: some View {
        let palette = look.palette
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text("模型前沿").font(.glass(.panelTitle))
                Spacer(minLength: 6)
                if let current {
                    Text("智能 \(number(current.intelligence)) · $\(number(current.price))")
                        .monospacedDigit()
                } else if !page.points.isEmpty {
                    Text("当前模型无评分")
                }
            }
            .lineLimit(1).minimumScaleFactor(0.85)
            if page.points.isEmpty {
                VStack(spacing: 8) {
                    Image(systemName: "chart.dots.scatter").font(.title2)
                    Text("暂无完整的价格和智能评分")
                }.frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                Canvas { context, size in draw(&context, in: size) }
                    .accessibilityElement()
                    .accessibilityLabel("每百万 token 价格与智能评分")
                    .accessibilityValue(page.points.map {
                        "\(label($0)) \(number($0.price)) 美元，\(number($0.intelligence)) 分"
                    }.joined(separator: "。"))
                HStack(spacing: 5) {
                    Circle().fill(Color(nsColor: palette.accent)).frame(width: 7, height: 7)
                    Text(current.map(label) ?? "可比较模型").lineLimit(1)
                    Spacer(minLength: 4)
                    Text("美元 / 百万 token").fixedSize()
                }
            }
        }
        .font(.glass(.caption))
        .foregroundStyle(Color(nsColor: palette.ink))
        .padding(16)
        .allowsHitTesting(false)
    }

    private func draw(_ context: inout GraphicsContext, in size: CGSize) {
        guard size.width > 90, size.height > 75,
              let minPrice = page.points.map(\.price).min(), let maxPrice = page.points.map(\.price).max(),
              let low = page.points.map(\.intelligence).min(), let high = page.points.map(\.intelligence).max() else { return }
        let palette = look.palette, secondary = Color(nsColor: palette.secondary)
        let accent = Color(nsColor: palette.accent)
        let ink = Color(nsColor: palette.ink)
        let grid = CGRect(x: 32, y: 16, width: size.width - 41, height: size.height - 40)
        let bottom = max(0, (floor(low / 5) - 1) * 5)
        let top = (floor(high / 5) + 1) * 5
        let minX = floor(log2(max(minPrice, 0.001))) - 0.5
        let maxX = max(minX + 2, ceil(log2(max(maxPrice, 0.001))) + 0.5)
        func x(_ cost: Double) -> CGFloat {
            grid.minX + (log2(max(0.001, cost)) - minX) / (maxX - minX) * grid.width
        }
        func y(_ score: Double) -> CGFloat {
            grid.maxY - (score - bottom) / (top - bottom) * grid.height
        }
        func rule(_ start: CGPoint, _ end: CGPoint, axis: Bool = false) {
            var line = Path()
            line.move(to: start)
            line.addLine(to: end)
            context.stroke(line, with: .color(secondary.opacity(axis ? 0.4 : 0.22)),
                           style: StrokeStyle(lineWidth: GlassStroke.separator, dash: axis ? [] : [3, 3]))
        }
        func caption(_ title: String, _ pt: CGPoint, _ anchor: UnitPoint) {
            context.draw(Text(title).font(.glass(.micro)).foregroundColor(palette.usesGlass ? ink : secondary),
                         at: pt, anchor: anchor)
        }
        let strideX = max(1, ceil((maxX - minX) * 44 / grid.width))
        for tick in stride(from: ceil(minX), to: maxX, by: strideX) {
            let cost = pow(2, tick), xpos = x(cost)
            rule(.init(x: xpos, y: grid.minY), .init(x: xpos, y: grid.maxY))
            caption("$" + number(cost), .init(x: xpos, y: grid.maxY + 6), .top)
        }
        let strideY = max(5, ceil((top - bottom) * 24 / grid.height / 5) * 5)
        for tick in stride(from: bottom, through: top, by: strideY) {
            rule(.init(x: grid.minX, y: y(tick)), .init(x: grid.maxX, y: y(tick)))
            caption(number(tick), .init(x: grid.minX - 5, y: y(tick)), .trailing)
        }
        rule(.init(x: grid.minX, y: grid.minY), .init(x: grid.minX, y: grid.maxY), axis: true)
        rule(.init(x: grid.minX, y: grid.maxY), .init(x: grid.maxX, y: grid.maxY), axis: true)
        caption("智能", .init(x: 0, y: 0), .topLeading)
        let active = current?.selector
        var occupied = [CGRect]()
        for point in page.points.sorted(by: { $0.selector == active && $1.selector != active }) {
            let on = point.selector == active, center = CGPoint(x: x(point.price), y: y(point.intelligence))
            let dot = CGRect(x: center.x - 5, y: center.y - 5, width: 10, height: 10)
            if on {
                context.fill(Path(ellipseIn: dot.insetBy(dx: -9, dy: -9)), with: .color(accent.opacity(0.16)))
                context.stroke(Path(ellipseIn: dot.insetBy(dx: -4, dy: -4)), with: .color(accent), lineWidth: GlassStroke.focus)
            }
            context.fill(Path(ellipseIn: dot), with: .color(accent.opacity(on ? 1 : 0.82)))
            context.stroke(Path(ellipseIn: dot), with: .color(Color(nsColor: palette.stock)), lineWidth: GlassStroke.hairline)
            let text = context.resolve(Text(label(point)).font(.glass(.micro))
                .foregroundColor(ink))
            let width = min(grid.width, text.measure(in: CGSize(width: grid.width, height: 16)).width + 8)
            let box = CGRect(x: min(grid.maxX - width, max(grid.minX, center.x - width / 2)),
                             y: center.y + 32 > grid.maxY ? center.y - 31 : center.y + 13, width: width, height: 16)
            if !occupied.contains(where: { $0.intersects(box) }) {
                context.fill(Path(roundedRect: box, cornerRadius: 4), with: .color(Color(nsColor: palette.stock).opacity(0.82)))
                context.draw(text, in: box.insetBy(dx: 4, dy: 1))
                occupied.append(box.insetBy(dx: -2, dy: -2))
            }
        }
    }
}
