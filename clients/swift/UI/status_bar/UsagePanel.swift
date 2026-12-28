import SwiftUI
import OmpClient

@MainActor
final class UsageState: ObservableObject {
    enum Section: String, CaseIterable { case overview = "概览", model = "模型明细", context = "上下文" }
    @Published var report: UsageReport?
    @Published var section = Section.overview
    var isPresented = false
    var onRefresh: (() -> Void)?
    var onContext: (() -> Void)?
    var onDismiss: (() -> Void)?
    var notice: String? {
        guard let report else { return "暂无用量报告" }
        if report.missing > 0 { return "有 \(report.missing) 次请求未报告用量，统计不完整" }
        return nil
    }
}

struct ContextMap {
    static let labels = ["系统提示", "工具定义", "环境", "指令文件", "技能", "消息", "可用空间", "压缩预留"]
    struct Cell {
        let owner: Int
        let covered: [Int]
    }
    let free, reserve: Int
    let amounts: [Int]
    let cells: [Cell]

    init(_ report: UsageReport) {
        let limit = report.capacity, used = min(limit, report.used)
        let trigger = report.threshold ?? limit
        reserve = limit - trigger
        free = max(0, trigger - used)
        let estimates = report.categories
        amounts = estimates + [free, reserve]
        // The provider reports total occupancy. The SDK estimates individual categories.
        let sum = estimates.map(Double.init).reduce(0, +)
        let weights = estimates.enumerated().map { i, count in
            sum > 0 ? Double(count) / sum * Double(used) : (i == 5 ? Double(used) : 0)
        } + [Double(free), Double(limit - used - free)]
        let size = Double(limit) / 256
        cells = (0..<256).map { i in
            let lower = Double(i) * size, upper = lower + size
            var offset = 0.0, best = 0.0, owner = 0
            var covered = [Int]()
            for (category, weight) in weights.enumerated() {
                let overlap = min(upper, offset + weight) - max(lower, offset)
                if overlap > 0 { covered.append(category) }
                if overlap > best { best = overlap; owner = category }
                offset += weight
            }
            return Cell(owner: owner, covered: covered)
        }
    }
}

struct UsageRing: View {
    @ObservedObject var meter: UsageState
    let palette: Palette
    @Environment(\.accessibilityReduceMotion) var reduced
    var body: some View {
        let usage = meter.report.map { min(1, Double($0.used) / Double(max(1, $0.capacity))) }
        let value = usage?.formatted(.percent.precision(.fractionLength(1))) ?? "暂无报告"
        Button { meter.onContext?() } label: {
            ZStack {
                Circle().stroke(Color(nsColor: palette.secondary).opacity(0.45), lineWidth: 2)
                Circle().trim(from: 0, to: usage ?? 0).stroke(Color(nsColor: palette.accent),
                    style: StrokeStyle(lineWidth: 2.5, lineCap: .round)).rotationEffect(.degrees(-90))
            }.frame(width: 14, height: 14).frame(width: 26, height: 26)
        }.buttonStyle(GlassPress(motion: !reduced))
            .accessibilityLabel("查看上下文").accessibilityValue(value).help("上下文 · " + value)
    }
}

struct UsagePanel: View {
    @ObservedObject var meter: UsageState
    let motion: Bool
    private let hovered = State<Int?>(initialValue: nil)
    private let pinned = State<Int?>(initialValue: nil)
    private let colors: [Color] = [.blue, .teal, .cyan, .indigo, .purple, .orange, .secondary.opacity(0.24), .pink.opacity(0.75)]

    var body: some View {
        VStack(alignment: .leading, spacing: 13) {
            HStack {
                Text("本会话用量").font(.headline)
                Spacer()
                Button { meter.onRefresh?() } label: { Image(systemName: "arrow.clockwise").frame(width: 26, height: 26) }
                    .help("刷新用量").accessibilityLabel("刷新用量")
                Button { meter.onDismiss?() } label: { Image(systemName: "xmark").frame(width: 26, height: 26) }
                    .help("关闭").accessibilityLabel("关闭用量").keyboardShortcut(.cancelAction)
            }.buttonStyle(GlassPress(motion: motion))
            Picker("视图", selection: $meter.section) {
                ForEach(UsageState.Section.allCases, id: \.self) { section in Text(section.rawValue).tag(section) }
            }.pickerStyle(.segmented).labelsHidden()
            if let notice = meter.notice {
                Label(notice, systemImage: "info.circle").foregroundStyle(.secondary)
            }
            if let report = meter.report {
                if meter.section == .context { diagram(report, ContextMap(report)) }
                if meter.section == .model {
                    Text(report.model).font(.headline).lineLimit(1).truncationMode(.middle)
                    metric("缓存读取", report.cacheRead.formatted())
                    metric("缓存写入", report.cacheWrite.formatted())
                    Text("供应商未提供账户剩余额度").foregroundStyle(.secondary)
                }
                if meter.section == .overview {
                    Text("截至上次完成的回复，不含草稿").foregroundStyle(.secondary)
                    metric("模型", report.model)
                    metric("已用上下文", report.used.formatted() + " / " + report.capacity.formatted())
                }
                metrics(report)
            }
        }
        .padding(18)
        .frame(width: 416)
        .font(.system(size: 12))
        .monospacedDigit()
        .animation(motion ? GlassMotion.selection : nil, value: meter.section)
    }

    private func metric(_ title: String, _ value: String) -> some View {
        HStack {
            Text(title).foregroundStyle(.secondary)
            Spacer()
            Text(value).lineLimit(1).truncationMode(.middle)
        }
    }

    private func metrics(_ report: UsageReport) -> some View {
        let input = report.input + report.cacheRead + report.cacheWrite
        let values = [
            "$" + report.cost.formatted(.number.precision(.fractionLength(0...6))),
            report.total.formatted(), input.formatted(), report.output.formatted(),
            report.cacheRate?.formatted(.percent.precision(.fractionLength(1))) ?? "—",
        ]
        return HStack(spacing: 6) {
            ForEach(0..<5, id: \.self) { i in
                VStack(spacing: 4) {
                    Text(["总金额", "总 Token", "输入", "输出", "缓存命中率"][i]).foregroundStyle(.secondary)
                    Text(values[i]).fontWeight(.medium)
                }.frame(maxWidth: .infinity).lineLimit(1).minimumScaleFactor(0.72)
            }
        }.font(.system(size: 11)).padding(.vertical, 10)
            .background(.primary.opacity(0.055), in: RoundedRectangle(cornerRadius: 10))
    }

    private func diagram(_ report: UsageReport, _ map: ContextMap) -> some View {
        let selected = hovered.wrappedValue ?? pinned.wrappedValue
        return VStack(alignment: .leading, spacing: 6) {
            metric("已用上下文", report.used.formatted() + " / " + report.capacity.formatted())
            metric("自动压缩阈值", report.threshold?.formatted() ?? "未启用")
            HStack(spacing: 18) {
                Grid(horizontalSpacing: 2, verticalSpacing: 2) {
                    ForEach(0..<16, id: \.self) { row in
                        GridRow {
                            ForEach(0..<16, id: \.self) { col in
                                let cell = map.cells[16 * row + col]
                                RoundedRectangle(cornerRadius: 2)
                                    .fill(colors[cell.owner])
                                    .frame(width: 9, height: 9)
                                    .opacity(selected.map { cell.covered.contains($0) ? 1 : 0.22 } ?? 1)
                                    .help(cell.covered.map { ContextMap.labels[$0] }.joined(separator: " · "))
                                    .onHover { hovered.wrappedValue = $0 ? cell.owner : nil }
                            }
                        }
                    }
                }.accessibilityHidden(true)
                VStack(spacing: 1) {
                    ForEach(ContextMap.labels.indices, id: \.self) { index in
                        Button {
                            pinned.wrappedValue = pinned.wrappedValue == index ? nil : index
                        } label: {
                            HStack {
                                Circle().fill(colors[index]).frame(width: 8, height: 8)
                                Text(ContextMap.labels[index])
                                Spacer()
                                Text(map.amounts[index].formatted())
                            }
                            .padding(.horizontal, 5).frame(height: 21)
                            .background(.primary.opacity(selected == index ? 0.08 : 0), in: Capsule())
                        }.buttonStyle(GlassPress(motion: motion))
                            .onHover { hovered.wrappedValue = $0 ? index : nil }
                    }
                }
            }
            Text("分类为估算值，方格按实际占用比例分配。").foregroundStyle(.secondary)
        }
    }
}
