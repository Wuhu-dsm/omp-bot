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
                Picker("按获准账号筛选", selection: $flow.filter) {
                    Text("全部请求").tag("")
                    ForEach(flow.accounts, id: \.id) { item in
                        Text(item.id + " · " + item.provider).tag(item.id)
                    }
                }.labelsHidden().accessibilityLabel("按获准账号筛选").frame(width: min(width / 2, 240))
            }
        }
        if rows.isEmpty {
            ProviderNotice(title: "暂无匹配记录", detail: flow.filter.isEmpty ? "发送消息后可在这里查看。" : "此账号没有可确认归属的请求。",
                           symbol: "chart.bar", secondary: secondary)
        } else {
            table(rows, width: width, source: flow.filter.isEmpty ? nil : flow.filter)
        }
        note("按 SDK 记录统计，同一请求内的重试不另计。输入、输出和缓存以 Token 计，费用以美元计。缺报显示“—”。")
        if flow.project { note("账号筛选只包含归属已确认的主请求。顾问和归属不明的请求只计入汇总。") }
        if !flow.advisors.isEmpty {
            Text("其中包含的顾问请求").font(.desktop(.title))
            table(flow.advisors, width: width, source: "顾问请求")
        }
        if flow.filter.isEmpty, let usage = context.session.snapshot.usage {
            Text("当前会话用量").font(.desktop(.title))
            VStack(spacing: 0) {
                detail("实收模型", "以会话回执为准", usage.model)
                if flow.project {
                    Divider()
                    detail("确认账号", "仅展示仍获准的账号", flow.confirmedAccount?.id ?? "归属不可用")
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

    @ViewBuilder var limits: some View {
        HStack {
            Text("项目剩余轮次").font(.desktop(.title))
            Spacer()
            DesktopBadge(title: "只读", symbol: "lock", palette: palette)
        }
        VStack(spacing: 0) {
            ForEach(flow.budgets, id: \.model) { item in
                budget(item)
                if item.model != flow.budgets.last?.model { Divider() }
            }
            if flow.budgets.isEmpty { detail("项目限额", "服务未上报轮次上限。", "—") }
        }.background(DesktopSurface(palette: palette, role: .tile))
        note("主轮按受理模型预留，耗尽即暂停。限流时仅允许已获授权的备用模型接手，顾问调用单独记录。")
        HStack {
            Text("账号策略").font(.desktop(.title))
            Spacer()
            link("管理账号") { context.show(.accounts) }
        }
        VStack(spacing: 0) {
            ForEach(flow.accounts, id: \.id) { item in
                let pinned = flow.directory?.account == item.id && flow.directory?.provider == item.provider
                HStack(spacing: 14) {
                    ProviderMark(id: item.provider, size: 18, look: context.look)
                    pair(item.id, item.provider + (pinned ? " · 已固定" : ""))
                    Spacer()
                    pair(item.priority?.formatted() ?? "—", "优先级").frame(minWidth: 66)
                    pair(item.reservePct.map { $0.formatted() + "%" } ?? "—", "保留比例").frame(minWidth: 75)
                    if let reclaim = item.reclaimAbovePct {
                        pair(reclaim.formatted() + "%", "回收阈值").frame(minWidth: 75)
                    }
                }.padding(13)
                if item.id != flow.accounts.last?.id { Divider() }
            }
            if flow.accounts.isEmpty { detail("当前没有可用账号", "", "—") }
        }.background(DesktopSurface(palette: palette, role: .tile))
        if let policy = flow.report?.details?.policy {
            note("默认保留比例为 \(policy.defaultReservePct.formatted())%。优先级和保留比例由授权策略提供。固定账号失效后需明确恢复自动选择。", symbol: "lock")
        }
    }

    func budget(_ item: UsageDashboard.Budget) -> some View {
        let model = flow.catalog?.items.first { $0.id == item.model }
        let ratio = item.limit > 0 ? Double(item.remaining) / Double(item.limit) : 0
        return HStack(spacing: 14) {
            if let model { ProviderMark(id: model.provider, size: 18, look: context.look) }
            pair(model?.title ?? item.model, model?.provider ?? "").frame(maxWidth: .infinity, alignment: .leading)
            ProgressView(value: ratio).progressViewStyle(.linear).tint(Color(nsColor: item.paused ? palette.warning : palette.accent))
                .frame(maxWidth: 260).accessibilityLabel("剩余轮次")
            pair("\(item.remaining.formatted()) / \(item.limit.formatted()) 轮", item.paused ? "已暂停" : "剩余轮次")
                .fixedSize().frame(minWidth: 90, alignment: .leading)
        }.padding(13)
    }
}
