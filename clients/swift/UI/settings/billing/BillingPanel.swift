import SwiftUI
import OmpClient

struct BillingContent: View {
    @StateObject var flow: BillingFlow
    @ObservedObject var meter: UsageState
    @Environment(\.accessibilityReduceMotion) private var reduced
    var context: SettingsContext { flow.context }
    var palette: Palette { context.look.palette }
    var secondary: Color { Color(nsColor: palette.secondary) }
    var warning: Color { Color(nsColor: palette.warning) }
    var press: DesktopPress { DesktopPress(motion: context.look.animatesControls, palette: palette) }

    init(flow: BillingFlow) {
        _flow = StateObject(wrappedValue: flow)
        meter = flow.meter
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                NianGaoSymbol(.gauge, context.look, size: 20)
                Text("用量与额度").font(.desktop(.title))
                Spacer()
                Button(action: context.close) { NianGaoSymbol(.close, context.look, size: 14) }
                    .buttonStyle(DesktopButtonStyle(palette: palette, motion: context.look.animatesControls, kind: .close))
                    .accessibilityLabel("关闭").help("关闭")
            }
            .padding(.horizontal, 24).frame(height: 60)
            toolbar.padding(.horizontal, 24).padding(.bottom, 14)
            Divider()
            GeometryReader { box in
                let width = max(270, min(862, box.size.width - 48))
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        if meter.loading {
                            ProgressView("正在读取用量…").controlSize(.small).frame(maxWidth: .infinity).padding(.top, 55)
                        } else if meter.failed {
                            ProviderNotice(title: "未能读取用量", detail: "请检查服务连接后刷新。没有可用的余额报告。",
                                           symbol: "exclamationmark.triangle", secondary: secondary)
                        } else if let report = flow.report {
                            if report.partial {
                                note("本次用量缺报。保留可核实的请求数，未知费用和 Token 数显示为“—”。",
                                     symbol: "exclamationmark.triangle")
                            }
                            switch flow.tab {
                            case .overview:
                                providerQuota(report, width: width)
                                summary(report, width: width)
                                UsageActivity(report: report, palette: palette, width: width,
                                              pinnedDay: flow.day, selectDay: { flow.day = $0 })
                            case .details: details(width: width)
                            }
                            if let zone = report.details?.timeZone { note("本地时区 · " + zone, symbol: "clock") }
                        }
                    }.frame(width: width, alignment: .leading)
                        .padding(.vertical, 18).frame(maxWidth: .infinity)
                }
                .id(flow.tab.rawValue)
            }
            if !context.editable {
                Divider()
                note("当前窗口只读", symbol: "lock").padding(.horizontal, 18).padding(.vertical, 10)
            }
        }
        .font(.desktop(.label))
        .settingsAppearance(context.look, refresh: flow.objectWillChange)
        .onAppear { flow.open() }.onDisappear { flow.dismiss() }
    }

    private var toolbar: some View {
        let tabs = BillingFlow.Tab.allCases
        return HStack(spacing: 12) {
            PanelTabs(names: tabs.map(\.title), selected: flow.tab.rawValue, palette: palette,
                      motion: context.look.animatesControls && !reduced) { flow.tab = tabs[$0] }
                .fixedSize()
            Spacer(minLength: 0)
            if let report = flow.report, !meter.loading {
                TimelineView(.periodic(from: .now, by: 10)) { instant in
                    Text(UsageFigures.updated(report.generatedAt, at: instant.date))
                }.font(.desktop(.caption)).foregroundStyle(secondary).lineLimit(1)
            }
            Button(action: flow.refresh) {
                NianGaoSymbol(.replay, context.look, size: 16).frame(width: 30, height: 30)
            }.buttonStyle(press).accessibilityLabel("刷新").help("刷新").disabled(meter.loading || !context.editable)
        }
    }

    private func summary(_ report: UsageDashboard, width: CGFloat) -> some View {
        let columns = width < 670 ? 2 : 4
        let priced = report.hasPricing, busiest = report.busiest
        let peak = busiest.map { priced ? UsageFigures.money($0.cost) : "\($0.requests.formatted()) 次" }
        let figures = [
            UsageFigures.Card(title: "请求记录", value: report.totalRequests.formatted(), detail: "近 53 周"),
            .init(title: "近 30 天", value: report.monthRequests.formatted(), detail: "次请求"),
            .init(title: "已报费用", value: priced ? UsageFigures.money(report.totalCost) : "—",
                  detail: priced ? "美元" : "暂无完整金额"),
            .init(title: priced ? "单日费用最高" : "单日请求最多", value: peak ?? "—", detail: busiest?.day ?? "暂无记录"),
        ]
        return LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: columns), spacing: 14) {
            ForEach(figures.indices, id: \.self) { i in
                let figure = figures[i]
                VStack(alignment: .leading, spacing: 5) {
                    Text(figure.title).foregroundStyle(secondary)
                    HStack(spacing: 10) {
                        Text(figure.value).font(.desktop(columns == 2 ? .readingCompactMetric : .readingMetric))
                            .monospacedDigit().minimumScaleFactor(0.8).layoutPriority(1)
                        if i == 1 && report.monthRequests > 0 {
                            UsageTrend(report: report, palette: palette).frame(height: 20)
                        }
                    }
                    Text(figure.detail).font(.desktop(.caption)).foregroundStyle(secondary)
                }
                .lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16).overlay(alignment: .leading) {
                    if i % columns != 0 { Divider() }
                }
            }
        }.padding(.vertical, 15).background(DesktopSurface(palette: palette, role: .tile))
    }

    func detail(_ title: String, _ subtitle: String, _ value: String) -> some View {
        HStack(spacing: 12) {
            pair(title, subtitle)
            Spacer()
            Text(value).lineLimit(2).multilineTextAlignment(.trailing).monospacedDigit()
        }.padding(13)
    }

    func pair(_ title: String, _ subtitle: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.desktop(.labelStrong)).lineLimit(2).truncationMode(.middle)
            if !subtitle.isEmpty { Text(subtitle).foregroundStyle(secondary).font(.desktop(.caption)) }
        }
    }

    func note(_ text: String, symbol: String = "info.circle") -> some View {
        Label(text, systemImage: symbol).foregroundStyle(secondary).font(.desktop(.caption))
            .fixedSize(horizontal: false, vertical: true)
    }
}
