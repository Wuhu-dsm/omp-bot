import Foundation

/// A complete catalogue from one public settings revision, never a mix of
/// live and speculative pages. Conditions and row order belong to the SDK.
public struct SettingsListing: Sendable {
    public let revision: String
    public let writable: Bool
    public let tabs: [String]
    public let items: [SettingRow]
    public let restrictions: [ToolRestriction]

    public func visible(tab: String? = nil) -> [SettingRow] {
        items.filter { $0.visible && (tab == nil || $0.tab == tab) }
    }
}

@MainActor
public final class SettingsBrowser {
    private let client: Connection
    private var generation = 0
    private var searchID = 0
    private var pending: SettingTicket?
    public private(set) var current: SettingsListing?
    public private(set) var preview: SettingsListing?
    public private(set) var matches: [SettingRow]?
    public private(set) var publishing = false
    public private(set) var reviewing = false
    public private(set) var query = ""
    public var listing: SettingsListing? { preview ?? current }
    public var edits: [SettingEdit] { pending?.edits ?? [] }
    public var expires: Int? { pending?.expires }
    public var canApply: Bool {
        guard let pending, !publishing, !reviewing, preview != nil, client.connected else { return false }
        return Double(pending.expires) > Date().timeIntervalSince1970 * 1000
    }

    public init(_ client: Connection) { self.client = client }

    private func read(_ active: Int, revision: String? = nil, ticket: SettingTicket? = nil,
                      query: String? = nil, request: Int? = nil) async throws -> SettingsListing {
        var cursor: SettingsPage?
        var seen = Set<String>()
        var rows: [SettingRow] = []
        repeat {
            let page = try await client.settings(query: query, after: cursor, revision: revision, preview: ticket)
            try Task.checkCancellation()
            guard active == generation, request == nil || request == searchID else { throw ClientError.staleSelection }
            for item in page.items {
                guard seen.insert(item.id).inserted, query == nil || item.visible else { throw ClientError.invalidFrame }
                rows.append(item)
            }
            if page.next == nil {
                guard rows.count == page.total else { throw ClientError.invalidFrame }
                return SettingsListing(revision: page.revision, writable: page.writable, tabs: page.tabs,
                                       items: rows, restrictions: page.restrictions)
            }
            cursor = page
        } while true
    }

    @discardableResult
    private func invalidate() -> Int {
        generation += 1
        query = ""
        reviewing = false
        matches = nil
        pending = nil
        preview = nil
        return generation
    }

    public func open() async throws {
        guard !publishing else { throw ClientError.busy }
        let ticket = pending, active = invalidate()
        current = nil
        if let ticket { _ = try? await client.finishSetting(ticket, confirm: false) }
        guard generation == active else { throw ClientError.staleSelection }
        current = try await read(active)
    }

    /// The service ranks SDK declarations. Localized titles can only add
    /// visible rows from the same catalogue; they never replace SDK values.
    public func search(_ text: String) async throws {
        guard !publishing, !reviewing, let listing else { throw ClientError.busy }
        let query = text.trimmingCharacters(in: .whitespacesAndNewlines)
        searchID += 1
        self.query = query
        matches = nil
        guard !query.isEmpty else { return }
        guard query.utf16.count <= 100, query.rangeOfCharacter(from: .controlCharacters) == nil else {
            throw ClientError.invalidFrame
        }
        let active = generation, request = searchID
        let found = try await read(active, revision: listing.revision, ticket: pending, query: query, request: request)
        let visible = listing.visible()
        let rows = Dictionary(uniqueKeysWithValues: visible.map { ($0.id, $0) })
        guard found.tabs == listing.tabs, found.restrictions == listing.restrictions,
              found.writable == listing.writable, found.items.allSatisfy({ rows[$0.id] == $0 }) else {
            throw ClientError.invalidFrame
        }
        let ranked = Set(found.items.map(\.id))
        matches = found.items + visible.filter { !ranked.contains($0.id) && $0.matchesDescription(query) }
    }

    public func review(_ changes: [SettingEdit]) async throws {
        guard !publishing else { throw ClientError.busy }
        guard let current, current.writable else { throw ClientError.readOnly }
        guard !changes.isEmpty else { return try await cancel() }
        let active = invalidate()
        reviewing = true
        defer { if generation == active { reviewing = false } }
        let ticket = try await client.stageSettings(changes, revision: current.revision)
        do {
            guard generation == active else { throw ClientError.staleSelection }
            let candidate = try await read(active, revision: current.revision, ticket: ticket)
            guard candidate.tabs == current.tabs, candidate.items.map(\.id) == current.items.map(\.id)
            else { throw ClientError.invalidFrame }
            for change in changes {
                if let tool = change.tool {
                    guard let rule = candidate.restrictions.first(where: { $0.tool == tool }),
                          rule.restriction.map({ PreferenceValue.option($0.rawValue) }) == change.value
                    else { throw ClientError.invalidFrame }
                } else {
                    guard let row = candidate.items.first(where: { $0.id == change.key }),
                          row.access == .setting, row.stored == (change.reset != true),
                          row.visible || change.reset == true else { throw ClientError.invalidFrame }
                }
            }
            preview = candidate
            pending = ticket
        } catch {
            _ = try? await client.finishSetting(ticket, confirm: false)
            throw error
        }
    }

    public func cancel() async throws {
        guard !publishing else { throw ClientError.busy }
        let ticket = pending
        invalidate()
        if let ticket { _ = try await client.finishSetting(ticket, confirm: false) }
    }

    public func apply() async throws {
        guard canApply, let ticket = pending else { throw ClientError.busy }
        let active = invalidate()
        publishing = true
        defer { publishing = false }
        // A disconnect after confirmation is ambiguous. Require a fresh read,
        // never resend the same decision or display an optimistic success.
        current = nil
        let receipt = try await client.finishSetting(ticket, confirm: true)
        current = try await read(active, revision: receipt.revision)
    }
}
