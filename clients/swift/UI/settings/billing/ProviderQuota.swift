import SwiftUI
import OmpClient

extension BillingContent {
    @ViewBuilder func providerQuota(_ report: UsageDashboard, width: CGFloat) -> some View {
        if let accounts = report.details?.accountQuotas, !accounts.isEmpty {
            ForEach(accounts) { account in
                VStack(alignment: .leading, spacing: 12) {
                    quotaHeading(providerTitle(account.provider, in: report) + " · 账号 " + account.account,
                                 fetchedAt: account.report?.fetchedAt)
                    if let quota = account.report {
                        quotaReport(quota, width: width)
                    } else {
                        missingQuota("供应商暂未返回额度。")
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("quota-account-" + account.id)
            }
        } else if report.details?.accountQuotas == nil, let quota = flow.quota {
            quotaHeading(providerTitle(quota.provider, in: report), fetchedAt: quota.fetchedAt)
            quotaReport(quota, width: width)
        } else {
            missingQuota(report.quotaStatus == "unsupported" ? "当前服务不提供账号额度。" : "供应商暂未返回额度。")
        }
    }

    private func providerTitle(_ provider: String, in report: UsageDashboard) -> String {
        report.providers.first { $0.provider == provider }?.name ?? provider
    }

    private func quotaHeading(_ title: String, fetchedAt: Int?) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).font(.desktop(.title)).accessibilityAddTraits(.isHeader)
            Spacer()
            if let fetchedAt {
                Text("更新于 " + timestamp(fetchedAt)).font(.desktop(.caption)).foregroundStyle(secondary)
            }
        }
    }

    @ViewBuilder
    private func quotaReport(_ quota: UsageDashboard.Quota, width: CGFloat) -> some View {
        let columns = width < 580 ? 1 : 2
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: columns), spacing: 12) {
            ForEach(quota.limits.indices, id: \.self) { index in
                window(quota.limits[index])
            }
        }
        if quota.limits.contains(where: { $0.unit == "unknown" }) {
            note("供应商未标明部分额度的单位，数值按原报告展示。")
        }
        Text("额度管理").font(.desktop(.title))
        VStack(spacing: 0) {
            let currency = quota.limits.filter { $0.unit == "usd" }
            if currency.isEmpty { detail("货币余额", "未报告货币单位或金额。", "—") }
            else {
                ForEach(currency.indices, id: \.self) { i in
                    detail("货币余额", currency[i].label, currency[i].remaining.map(UsageFigures.money) ?? "—")
                }
            }
            if let credits = quota.resetCredits {
                Divider()
                detail("可用重置次数", credits.expiresAt.map { timestamp($0) + " 到期" } ?? "到期时间未上报",
                       "\(credits.redeemableCount) 次可兑换 · 已存 \(credits.bankedCount) 次")
            }
            Divider()
            detail("手动重置", "查看和刷新报告不会兑换额度。", "未授权")
        }.background(DesktopSurface(palette: palette, role: .tile))
    }

    private func missingQuota(_ reason: String) -> some View {
        VStack(spacing: 0) {
            detail("额度余额", reason, "—")
            Divider()
            detail("下次重置", "未收到可用报告。", "—")
        }.background(DesktopSurface(palette: palette, role: .tile))
    }

    private func window(_ amount: UsageDashboard.Limit) -> some View {
        let fraction = amount.remainingFraction
        let paused = amount.status == "exhausted"
        let title = UsageFigures.period(amount.label)
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(title).font(.desktop(.labelStrong))
                Spacer()
                if paused { Text("额度已耗尽").foregroundStyle(warning) }
                else if let fraction { Text(fraction.formatted(.percent.precision(.fractionLength(0...2))) + " 剩余") }
            }
            HStack(alignment: .lastTextBaseline, spacing: 6) {
                Text(amount.remaining?.formatted() ?? "—").font(.desktop(.readingMetric)).minimumScaleFactor(0.72)
                Text("/ " + (amount.limit?.formatted() ?? "—")).foregroundStyle(secondary)
                if amount.unit != "unknown" { Text(amount.unit).foregroundStyle(secondary) }
            }.monospacedDigit().lineLimit(1)
            if let fraction, (0...1).contains(fraction) {
                ProgressView(value: fraction).progressViewStyle(.linear)
                    .tint(Color(nsColor: paused ? palette.warning : palette.accent))
                    .accessibilityLabel("剩余额度")
            }
            HStack(spacing: 8) {
                Text("已用 " + (amount.used?.formatted() ?? "—"))
                if let duration = amount.durationMs {
                    let interval = Duration.milliseconds(duration)
                    Text("周期 " + interval.formatted(.units(allowed: [.days, .hours, .minutes, .seconds], width: .abbreviated)))
                }
            }.font(.desktop(.caption)).foregroundStyle(secondary)
            Text(amount.resetAt.map { timestamp($0) + " 重置" } ?? "未报告重置时间")
                .font(.desktop(.caption)).foregroundStyle(secondary)
        }.frame(maxWidth: .infinity, alignment: .leading).padding(15).background(DesktopSurface(palette: palette, role: .tile))
    }

    private func timestamp(_ milliseconds: Int) -> String {
        Date(timeIntervalSince1970: TimeInterval(milliseconds) / 1000)
            .formatted(date: .abbreviated, time: .shortened)
    }
}
