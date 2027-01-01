import SwiftUI
import OmpClient

extension BillingContent {
    func requestTitle(_ rows: [BillingRow]) -> String {
        let count = rows.reduce(0) { $0 + $1.requests }
        return "请求记录 · \(count.formatted()) 条"
    }

    @ViewBuilder func details(width: CGFloat) -> some View {
        let rows = flow.rows
        HStack {
            Text(requestTitle(rows)).font(.desktop(.title))
            Spacer()
            if !flow.accounts.isEmpty {
                Picker("按账号筛选", selection: $flow.filter) {
                    Text("全部请求").tag("")
                    ForEach(flow.accounts, id: \.id) { item in
                        Text(item.account + " · " + item.provider).tag(item.id)
                    }
                }.buttonPointer().labelsHidden().accessibilityLabel("按账号筛选").frame(width: min(width / 2, 240))
            }
        }
        if rows.isEmpty {
            ProviderNotice(title: "暂无匹配记录", detail: flow.filter.isEmpty ? "发送消息后可在这里查看。" : "此账号没有可确认归属的请求。",
                           symbol: "chart.bar", secondary: secondary)
        } else {
            table(rows, width: width, source: flow.accounts.first(where: { $0.id == flow.filter })?.account)
        }
        note("按 SDK 记录统计，同一请求内的重试不另计。输入、输出和缓存以 Token 计，费用以美元计。缺报显示“—”。")
        if !flow.accounts.isEmpty { note("账号筛选只包含归属已确认的主请求。顾问和归属不明的请求只计入汇总。") }
        if !flow.advisors.isEmpty {
            Text("其中包含的顾问请求").font(.desktop(.title))
            table(flow.advisors, width: width, source: "顾问请求")
        }
        if flow.filter.isEmpty, let usage = context.session.snapshot.usage {
            Text("当前会话用量").font(.desktop(.title))
            VStack(spacing: 0) {
                detail("实收模型", "以会话回执为准", usage.model)
                if let owner = flow.confirmedAccount {
                    Divider()
                    detail("确认账号", owner.provider, owner.account)
                }
            }.background(DesktopSurface(palette: palette, role: .tile))
        }
    }

    private func table(_ rows: [BillingRow], width: CGFloat, source: String?) -> some View {
        let unit = max(76, (width - 88) / 8.5)
        return ScrollView(.horizontal) {
            VStack(spacing: 0) {
                HStack(spacing: 10) {
                    Text("实际模型与归属").frame(width: unit * 2.5, alignment: .leading)
                    ForEach(["请求", "输入", "输出", "缓存读", "缓存写", "费用"], id: \.self) { name in
                        Text(name).frame(width: unit, alignment: .trailing)
                    }
                }.font(.desktop(.captionStrong)).foregroundStyle(secondary).padding(.vertical, 12)
                ForEach(rows.indices, id: \.self) { index in
                    let row = rows[index]
                    let name = flow.catalog?.items.first { $0.id == row.model && $0.provider == row.provider }?.title
                    let detail = source.map { row.provider + " · " + $0 } ?? row.provider
                    let values = [row.requests.formatted()] + row.counts + [row.cost.map(UsageFigures.money) ?? "—"]
                    Divider()
                    HStack(spacing: 10) {
                        pair(name ?? row.model, detail).frame(width: unit * 2.5, alignment: .leading).help(row.model)
                        ForEach(values.indices, id: \.self) { i in
                            Text(values[i]).monospacedDigit().lineLimit(1)
                                .minimumScaleFactor(DesktopTextRole.micro.size / DesktopTextRole.label.size)
                                .frame(width: unit, alignment: .trailing).help(values[i])
                        }
                    }.padding(.vertical, 11)
                }
            }.padding(.horizontal, 14)
        }.background(DesktopSurface(palette: palette, role: .tile))
    }
}
