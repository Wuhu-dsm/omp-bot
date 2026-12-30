import SwiftUI
import OmpClient

extension UsageDashboard {
    var hasPricing: Bool { priced && !partial && models.allSatisfy { $0.missing == 0 } }
}

struct UsageOverview: View {
    @ObservedObject var meter: UsageState
    let palette: Palette
    let motion: Bool
    let width: CGFloat
    private var compact: Bool { width < 720 }
    private var report: UsageDashboard? { meter.dashboard }
    private var secondary: Color { Color(nsColor: palette.secondary) }
    private var line: some View { Color(nsColor: palette.line).opacity(0.65).frame(height: GlassStroke.separator) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            toolbar
            summary
            if meter.section == .model { details } else {
                quotas
                if let report {
                    UsageActivity(report: report, palette: palette, width: width - 40)
                }
            }
            if let prediction = meter.prediction {
                HStack {
                    Text("整句建议 · 本次打开").foregroundStyle(secondary)
                    Spacer()
                    Text("\(prediction.total.formatted()) Token")
                    if let cost = prediction.cost { Text(UsageFigures.money(cost)) }
                }.font(.glass(.caption))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var toolbar: some View {
        HStack(spacing: 10) {
            PanelTabs(names: ["概览", "明细"], selected: meter.section == .model ? 1 : 0,
                      palette: palette, motion: motion) { meter.section = $0 == 1 ? .model : .overview }
                .padding(3).background(GlassInset(palette: palette))
            Spacer(minLength: 0)
            Group {
                if meter.loading {
                    Text("正在更新…")
                } else if let report {
                    TimelineView(.periodic(from: .now, by: 10)) { time in
                        Text(UsageFigures.updated(report.generatedAt, at: time.date))
                    }
                } else { Text("暂无记录") }
            }
            .font(.glass(.caption)).foregroundStyle(secondary).lineLimit(1)
            Button {
                meter.refresh()
            } label: {
                Label("刷新", systemImage: "arrow.clockwise").padding(.horizontal, 12).frame(height: 30)
                    .background(GlassInset(palette: palette))
            }.fixedSize().disabled(meter.loading)
        }
    }

    private var summary: some View {
        let columns = compact ? 2 : 4, cards = UsageFigures.cards(report)
        return LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: columns), spacing: 12) {
            ForEach(cards.indices, id: \.self) { i in
                let item = cards[i]
                VStack(alignment: .leading, spacing: 5) {
                    Text(item.title).foregroundStyle(secondary)
                    HStack(spacing: 6) {
                        Text(item.value).font(.glass(compact ? .readingCompactMetric : .readingMetric)).monospacedDigit()
                            .layoutPriority(1)
                        if i == 2, let report {
                            UsageTrend(report: report, palette: palette).frame(height: 21)
                        }
                    }.frame(height: 28)
                    Text(item.detail).font(.glass(.caption)).foregroundStyle(secondary)
                }
                .lineLimit(1).minimumScaleFactor(0.78).help(item.detail)
                .padding(.horizontal, compact ? 10 : 16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .overlay(alignment: .leading) {
                    if i % columns != 0 { Color(nsColor: palette.line).opacity(0.65).frame(width: GlassStroke.separator) }
                }
            }
        }
        .padding(.vertical, 14).background(GlassInset(palette: palette))
    }

    private var quotas: some View {
        let providers = report?.providers ?? []
        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("模型额度").font(.glass(.title))
                Spacer()
                if !providers.isEmpty { Text("\(providers.count) 个服务商").foregroundStyle(secondary) }
            }
            line
            if providers.isEmpty {
                Text(meter.loading ? "正在读取额度…" : report?.quotaStatus == "unsupported" ?
                     "当前服务不提供账户额度" : "未收到服务商的额度报告")
                    .foregroundStyle(secondary)
            }
            ForEach(providers.indices, id: \.self) { i in
                if i != 0 { line }
                let provider = providers[i]
                let status = provider.windows.compactMap(\.fraction).max()
                let layout = compact ? AnyLayout(VStackLayout(alignment: .leading, spacing: 9)) :
                                       AnyLayout(HStackLayout(alignment: .top, spacing: 16))
                layout {
                    HStack(spacing: 7) {
                        Circle().fill(Color(nsColor: status.map { $0 >= 1 ? palette.warning : palette.success } ?? palette.muted))
                            .frame(width: 7, height: 7)
                        Text(UsageFigures.provider(provider.name)).font(.glass(.labelStrong)).lineLimit(1)
                    }.frame(width: compact ? nil : 194, height: 20, alignment: .leading)
                    VStack(spacing: 8) {
                        ForEach(provider.windows.indices, id: \.self) { j in
                            quota(provider.windows[j])
                        }
                    }
                }
            }
        }
        .padding(.vertical, 8)
    }

    private func quota(_ value: UsageDashboard.Window) -> some View {
        let title = UsageFigures.period(value.label)
        return HStack(spacing: 10) {
            Text(title).lineLimit(1).truncationMode(.middle)
                .frame(width: compact ? 112 : 176, alignment: .leading).help(title)
            GeometryReader { box in
                Capsule().fill(Color(nsColor: palette.ink).opacity(0.09)).overlay(alignment: .leading) {
                    if let fraction = value.fraction, fraction > 0 {
                        Capsule().fill(fraction >= 1 ? Color(nsColor: palette.warning) : secondary)
                            .frame(width: box.size.width * min(1, fraction))
                    }
                }
            }.frame(height: 6)
            Text(value.fraction.map(UsageFigures.left) ?? value.amount ?? "—")
                .frame(width: 82, alignment: .trailing)
            if let reset = value.resetAt {
                TimelineView(.periodic(from: .now, by: 60)) { time in
                    Text(UsageFigures.reset(reset, at: time.date))
                }
                .font(.glass(.caption)).foregroundStyle(secondary)
                .frame(width: 124, alignment: .trailing)
            } else {
                Text("未报告重置时间").foregroundStyle(secondary).font(.glass(.caption))
                    .frame(width: 124, alignment: .trailing)
            }
        }
        .frame(height: 20).lineLimit(1).minimumScaleFactor(0.75)
    }

    private var details: some View {
        let models = report?.models ?? []
        let unit = max(78, (width - 40 - 60) / 7)
        return VStack(alignment: .leading, spacing: 9) {
            HStack {
                Text("模型用量").font(.glass(.title))
                Spacer()
                Text("共 \(UsageFigures.total(models)) Token").foregroundStyle(secondary)
            }
            ScrollView(.horizontal) {
                VStack(spacing: 0) {
                    tableRow(["模型", "输入", "输出", "缓存命中", "请求", "费用"], unit: unit)
                        .foregroundStyle(secondary)
                    ForEach(models.indices, id: \.self) { i in
                        let m = models[i]
                        line
                        let amount = report?.hasPricing == true ? UsageFigures.money(m.cost) : "—"
                        tableRow([m.model] + UsageFigures.counts(m) + [amount], unit: unit)
                            .help(UsageFigures.provider(m.provider) + " · " + m.model)
                    }
                }
            }
            if models.isEmpty { Text(meter.loading ? "正在读取用量…" : "暂无模型用量记录").foregroundStyle(secondary) }
        }
    }

    private func tableRow(_ values: [String], unit: CGFloat) -> some View {
        HStack(spacing: 12) {
            ForEach(values.indices, id: \.self) { i in
                Text(values[i]).lineLimit(1).truncationMode(.middle).minimumScaleFactor(0.78)
                    .frame(width: unit * (i == 0 ? 2 : 1), alignment: i == 0 ? .leading : .trailing)
            }
        }.padding(.vertical, 10)
    }
}

enum UsageFigures {
    static func total(_ models: [UsageDashboard.Model]) -> String {
        guard !models.isEmpty, models.allSatisfy({ $0.missing == 0 }) else { return "—" }
        return models.reduce(0) { $0 + $1.total }.formatted()
    }

    static func counts(_ model: UsageDashboard.Model) -> [String] {
        let requests = model.requests.formatted()
        guard model.missing == 0 else { return ["—", "—", "—", requests] }
        return [(model.input + model.cacheRead + model.cacheWrite).formatted(),
                model.output.formatted(), model.cacheRead.formatted(), requests]
    }

    struct Card { let title, value, detail: String }

    static func money(_ value: Double) -> String {
        let digits = value != 0 && value < 0.01 ? 6 : 2
        return "$" + value.formatted(.number.precision(.fractionLength(2...digits)))
    }

    static func provider(_ value: String) -> String {
        value.replacingOccurrences(of: " (China)", with: "（中国）")
    }

    static func period(_ raw: String) -> String {
        switch raw.lowercased() {
        case "weekly limit": return "每周额度"
        case "monthly total": return "每月总额度"
        case "monthly code": return "每月代码额度"
        case "monthly limit": return "每月额度"
        case "daily limit": return "每日额度"
        case "total quota": return "总额度"
        default:
            let n = raw.prefix(while: \.isNumber)
            let units = ["s limit": "秒", "m limit": "分钟", "h limit": "小时", "d limit": "天"]
            if !n.isEmpty, let unit = units[String(raw.dropFirst(n.count).lowercased())] {
                return "\(n) \(unit)额度"
            }
            return raw.replacingOccurrences(of: "Limit #", with: "额度 #")
        }
    }

    static func left(_ fraction: Double) -> String {
        "剩余 " + max(0, min(1, 1 - fraction)).formatted(.percent.precision(.fractionLength(0...1)))
    }

    static func updated(_ stamp: Int, at time: Date) -> String {
        let seconds = max(0, Int(time.timeIntervalSince1970) - stamp / 1000)
        if seconds < 10 { return "刚刚更新" }
        if seconds < 60 { return "\(seconds) 秒前更新" }
        if seconds < 3600 { return "\(seconds / 60) 分钟前更新" }
        return "\(seconds / 3600) 小时前更新"
    }

    static func reset(_ stamp: Int, at time: Date) -> String {
        let mins = Int(ceil((Double(stamp) / 1000 - time.timeIntervalSince1970) / 60))
        if mins <= 0 { return "已到重置时间" }
        if mins < 60 { return "\(mins) 分钟后重置" }
        if mins < 1440 { return "\(mins / 60) 时 \(mins % 60) 分后重置" }
        return "\(mins / 1440) 天 \(mins / 60 % 24) 时后重置"
    }

    static func cards(_ data: UsageDashboard?) -> [Card] {
        let limits = (data?.providers ?? []).flatMap { owner in
            owner.windows.compactMap { w in
                w.fraction.map { ($0, period(w.label) + " · " + provider(owner.name)) }
            }
        }
        let top = limits.max { $0.0 < $1.0 }
        func amount(_ cost: Double, _ requests: Int) -> String {
            data?.hasPricing == true ? money(cost) : "\(requests.formatted()) 次"
        }
        func detail(_ count: Int) -> String {
            if data?.partial == true { return "请求数 · 统计不完整" }
            return data?.hasPricing == true ? "\(count) 次请求" : "请求数 · 无计价"
        }
        let peak = data?.busiest
        return [
            Card(title: "最紧额度", value: top.map { left($0.0) } ?? "—", detail: top?.1 ?? "暂无额度报告"),
            Card(title: "过去一年", value: data.map { amount($0.totalCost, $0.totalRequests) } ?? "—",
                 detail: data.map { detail($0.totalRequests) } ?? "暂无记录"),
            Card(title: "近 30 天", value: data.map { amount($0.monthCost, $0.monthRequests) } ?? "—",
                 detail: data.map { detail($0.monthRequests) } ?? "暂无记录"),
            Card(title: "最忙一天", value: peak.map { amount($0.cost, $0.requests) } ?? "—",
                 detail: peak.map { "\($0.day.suffix(5)) · \($0.requests) 次请求" } ?? "暂无记录"),
        ]
    }
}
