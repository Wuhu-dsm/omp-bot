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
        case overview, details, limits
        var title: String {
            switch self {
            case .overview: "概览"
            case .details: "明细"
            case .limits: "预算与限额"
            }
        }
    }
    let context: SettingsContext
    let meter = UsageState()
    let project: Bool
    @Published var tab = Tab.overview
    @Published var filter = ""
    @Published var day: Int?
    private(set) var catalog: ModelCatalog?
    private(set) var directory: ProviderDirectory?
    private let link: Connection?
    private let conversation: String?

    init(context: SettingsContext) {
        self.context = context
        project = context.session.service?.project == true
        link = context.connection
        conversation = context.conversation
    }

    var report: UsageDashboard? { meter.dashboard }
    var budgets: [UsageDashboard.Budget] { project ? report?.details?.budgets ?? [] : [] }
    var currentBudget: UsageDashboard.Budget? { budgets.first { $0.model == catalog?.model } }
    var accounts: [UsageDashboard.Account] { project ? report?.details?.policy?.accounts ?? [] : [] }
    var confirmedAccount: UsageDashboard.Account? {
        guard let usage = context.session.snapshot.usage, let alias = usage.account,
              let owner = accounts.first(where: { $0.id == alias }),
              report?.details?.attribution?.contains(where: {
                  $0.provider == owner.provider && $0.account == owner.id && $0.model == usage.model
              }) == true else { return nil }
        return owner
    }
    var quota: UsageDashboard.Quota? { !project && report?.quotaStatus == "available" ? report?.details?.quota : nil }
    var limits: [UsageDashboard.Limit] { quota?.limits ?? [] }
    var rows: [BillingRow] {
        guard let report else { return [] }
        if filter.isEmpty { return report.models.map { BillingRow($0, priced: report.hasPricing) } }
        guard let owner = accounts.first(where: { $0.id == filter }) else { return [] }
        return (report.details?.attribution ?? []).filter { $0.account == owner.id && $0.provider == owner.provider }
            .map(BillingRow.init)
    }
    var advisors: [BillingRow] {
        guard filter.isEmpty, let report else { return [] }
        return (report.details?.advisors ?? []).map { BillingRow($0, priced: report.hasPricing) }
    }
    var currentModel: ModelOption? { catalog?.items.first { $0.id == catalog?.model } }

    func open() {
        guard !meter.isPresented else { return }
        meter.isPresented = true
        context.settingsKeys? { [weak self] in self?.handle($0) ?? false }
        meter.fetch = { [weak self] refresh in
            guard let self, let link = self.link, self.current else { throw ClientError.disconnected }
            let report = try await link.dashboard(refresh: refresh)
            guard self.current else { throw ClientError.staleSelection }
            if self.project {
                let catalog = link.supportsModels ? try? await link.models(self.conversation) : nil
                let directory = link.supportsProviders ? try? await link.providers(self.conversation) : nil
                guard self.current else { throw ClientError.staleSelection }
                self.catalog = catalog
                self.directory = directory
                let prior = self.accounts.first { $0.id == self.filter }
                if report.details?.policy?.accounts.contains(where: {
                    $0.id == prior?.id && $0.provider == prior?.provider
                }) != true { self.filter = "" }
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
