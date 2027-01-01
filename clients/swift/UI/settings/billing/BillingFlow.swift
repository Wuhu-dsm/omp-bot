import SwiftUI
import OmpClient

/// The main table already includes all dashboard activity. Its advisor subset
/// is shown separately, never added to the total or assigned to an account.
struct BillingRow {
    let provider, model: String
    let requests: Int
    let counts: [String]
    let cost: Double?

    init(_ item: UsageDashboard.Model, priced: Bool) {
        provider = item.provider
        model = item.model
        requests = item.requests
        counts = [item.input, item.output, item.cacheRead, item.cacheWrite].map {
            item.missing == 0 ? $0.formatted() : "—"
        }
        cost = priced && item.missing == 0 ? item.cost : nil
    }

    init(_ item: UsageDashboard.Attribution) {
        provider = item.provider
        model = item.model
        requests = item.requests
        counts = [item.input, item.output, item.cacheRead, item.cacheWrite].map { $0?.formatted() ?? "—" }
        cost = item.cost
    }
}

@MainActor
final class BillingFlow: ObservableObject {
    enum Tab: Int, CaseIterable {
        case overview, details
        var title: String {
            switch self {
            case .overview: "概览"
            case .details: "明细"
            }
        }
    }
    let context: SettingsContext
    let meter = UsageState()
    @Published var tab = Tab.overview
    @Published var filter = ""
    @Published var day: Int?
    private(set) var catalog: ModelCatalog?
    private let link: Connection?
    private let conversation: String?

    init(context: SettingsContext) {
        self.context = context
        link = context.connection
        conversation = context.conversation
    }

    var report: UsageDashboard? { meter.dashboard }
    var accounts: [UsageDashboard.AccountQuota] { report?.details?.accountQuotas ?? [] }
    var confirmedAccount: UsageDashboard.AccountQuota? {
        guard let usage = context.session.snapshot.usage, let account = usage.account else { return nil }
        return accounts.first { owner in
            owner.account == account && report?.details?.attribution?.contains {
                $0.provider == owner.provider && $0.account == owner.account && $0.model == usage.model
            } == true
        }
    }
    var rows: [BillingRow] {
        guard let report else { return [] }
        if filter.isEmpty { return report.models.map { BillingRow($0, priced: report.hasPricing) } }
        guard let owner = accounts.first(where: { $0.id == filter }) else { return [] }
        return (report.details?.attribution ?? []).filter { $0.account == owner.account && $0.provider == owner.provider }
            .map(BillingRow.init)
    }
    var advisors: [BillingRow] {
        guard filter.isEmpty, let report else { return [] }
        return (report.details?.advisors ?? []).map { BillingRow($0, priced: report.hasPricing) }
    }

    func open() {
        guard !meter.isPresented else { return }
        meter.isPresented = true
        context.settingsKeys? { [weak self] in self?.handle($0) ?? false }
        meter.fetch = { [weak self] refresh in
            guard let self, let link = self.link, self.current else { throw ClientError.disconnected }
            let report = try await link.dashboard(refresh: refresh)
            guard self.current else { throw ClientError.staleSelection }
            let catalog = link.supportsModels ? try? await link.models(self.conversation) : nil
            guard self.current else { throw ClientError.staleSelection }
            self.catalog = catalog
            if report.details?.accountQuotas?.contains(where: { $0.id == self.filter }) != true {
                self.filter = ""
            }
            self.day = report.days.indices.last
            return report
        }
        meter.load()
    }

    private var current: Bool {
        meter.isPresented && !Task.isCancelled && context.connection === link && context.conversation == conversation
    }

    func refresh() {
        guard current, context.editable else { return }
        meter.refresh()
    }

    func dismiss() {
        meter.isPresented = false
        meter.dismiss()
    }

    func handle(_ event: NSEvent) -> Bool {
        guard event.modifierFlags.intersection([.command, .control, .option, .shift]).isEmpty else { return false }
        if event.keyCode == 53 { context.close(); return true }
        guard tab == .overview, let day, let report else { return false }
        let offset: Int
        switch event.keyCode {
        case 123: offset = -7
        case 124: offset = 7
        case 125: offset = 1
        case 126: offset = -1
        default: return false
        }
        if report.days.indices.contains(day + offset) { self.day = day + offset }
        return true
    }
}
