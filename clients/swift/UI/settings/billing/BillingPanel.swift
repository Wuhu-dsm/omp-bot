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
    var press: GlassPress { GlassPress(motion: context.look.motion) }

    init(flow: BillingFlow) {
        _flow = StateObject(wrappedValue: flow)
        meter = flow.meter
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Label("用量与额度", systemImage: "chart.bar").font(.glass(.panelTitle))
                Spacer()
                Button(action: context.close) { Image(systemName: "xmark").frame(width: 28, height: 28) }
                    .buttonStyle(press).accessibilityLabel("关闭")
            }.padding(.horizontal, 19).padding(.vertical, 11)
            Divider()
            GeometryReader { box in
                let width = max(270, min(862, box.size.width - 48))
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        toolbar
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
                                if !flow.project { providerQuota(report, width: width) }
                                summary(report, width: width)
                                UsageActivity(report: report, palette: palette, width: width,
                                              pinnedDay: flow.day, selectDay: { flow.day = $0 })
                                if flow.project { currentProject(report) }
                            case .details: details(width: width)
                            case .limits: limits
                            }
                            if let zone = report.details?.timeZone { note("本地时区 · " + zone, symbol: "clock") }
                        }
                    }.frame(width: width, alignment: .leading)
                        .padding(.vertical, 18).frame(maxWidth: .infinity)
                }
            }
            Divider()
            HStack {
                if !context.editable { note("当前窗口只读", symbol: "lock") }
                Spacer()
                Button(action: context.close) {
                    Text("关闭").font(.glass(.labelStrong)).padding(.horizontal, 14).frame(height: 30).background(GlassInset(palette: palette))
                }.buttonStyle(press)
            }.padding(.horizontal, 18).padding(.vertical, 10)
        }
        .font(.glass(.label)).foregroundStyle(Color(nsColor: palette.ink))
        .onAppear { flow.open() }.onDisappear { flow.dismiss() }
    }

    private var toolbar: some View {
        let tabs = BillingFlow.Tab.allCases.filter { flow.project || $0 != .limits }
        return HStack(spacing: 12) {
            GlassBadge(title: flow.project ? "当前项目" : context.session.service?.chatOnly == true ? "个人授权" : "本机记录",
                       symbol: flow.project ? "folder" : "person", palette: palette, glass: context.look.usesGlass)
            PanelTabs(names: tabs.map(\.title), selected: flow.tab.rawValue, palette: palette,
                      motion: context.look.motion && !reduced) { flow.tab = tabs[$0] }
                .padding(3).background(GlassInset(palette: palette))
            Spacer(minLength: 0)
            if let report = flow.report, !meter.loading {
                TimelineView(.periodic(from: .now, by: 10)) { instant in
                    Text(UsageFigures.updated(report.generatedAt, at: instant.date))
                }.font(.glass(.caption)).foregroundStyle(secondary).lineLimit(1)
            }
            Button(action: flow.refresh) {
                Label("刷新", systemImage: "arrow.clockwise").font(.glass(.labelStrong))
                    .padding(.horizontal, 10).frame(height: 30)
                    .background(GlassInset(palette: palette))
            }.buttonStyle(press).fixedSize().disabled(meter.loading || !context.editable)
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
                        Text(figure.value).font(.glass(columns == 2 ? .readingCompactMetric : .readingMetric))
                            .monospacedDigit().minimumScaleFactor(0.8).layoutPriority(1)
                        if i == 1 && report.monthRequests > 0 {
                            UsageTrend(report: report, palette: palette).frame(height: 20)
                        }
                    }
                    Text(figure.detail).font(.glass(.caption)).foregroundStyle(secondary)
                }
                .lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16).overlay(alignment: .leading) {
                    if i % columns != 0 { Divider() }
                }
            }
        }.padding(.vertical, 15).background(GlassInset(palette: palette))
    }

    private func currentProject(_ report: UsageDashboard) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("当前项目").font(.glass(.title))
                Spacer()
                link("查看全部限额") { flow.tab = .limits }
            }
            VStack(spacing: 0) {
                if let item = flow.currentBudget { budget(item) }
                else { detail(flow.currentModel?.title ?? "未选择模型", "上限未上报", "—") }
                Divider()
                detail("供应商余额", report.quotaStatus == "unsupported" ?
                       "项目没有获准的供应商额度报告。" : "未收到供应商的额度报告。", "—")
            }.background(GlassInset(palette: palette))
        }
    }

    func link(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Text(title).font(.glass(.labelStrong))
                Image(systemName: "chevron.right").font(.system(size: 11))
            }.padding(.horizontal, 10).frame(height: 28)
        }.buttonStyle(press)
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
            Text(title).font(.glass(.labelStrong)).lineLimit(2).truncationMode(.middle)
            if !subtitle.isEmpty { Text(subtitle).foregroundStyle(secondary).font(.glass(.caption)) }
        }
    }

    func note(_ text: String, symbol: String = "info.circle") -> some View {
        Label(text, systemImage: symbol).foregroundStyle(secondary).font(.glass(.caption))
            .fixedSize(horizontal: false, vertical: true)
    }
}
