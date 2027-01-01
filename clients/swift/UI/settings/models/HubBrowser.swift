import SwiftUI
import OmpClient

struct HubSection<Element>: Identifiable {
    let id: String
    let title: String
    let items: [Element]
}

extension ModelWorkspace {
    var scopeList: [HubScope] {
        let ids = Set(providers.map(\.id) + (page?.items.map(\.provider) ?? []))
        return [.roles, .all] + ids.map(HubScope.provider).sorted {
            scopeTitle($0).localizedStandardCompare(scopeTitle($1)) == .orderedAscending
        }
    }

    func scopeTitle(_ value: HubScope) -> String {
        switch value {
        case .roles: "角色"
        case .all: "全部模型"
        case let .provider(id): page?.items.first { $0.provider == id }?.providerLabel ?? id
        }
    }

    func scopeCount(_ value: HubScope) -> Int {
        switch value {
        case .roles: draft.roles.count
        case .all: page?.items.filter(eligible).count ?? 0
        case let .provider(id): page?.items.filter { $0.provider == id && eligible($0) }.count ?? 0
        }
    }

    func scopeAuthorized(_ id: String) -> Bool {
        providers.first { $0.id == id }?.accounts.contains { $0.state == .available } == true ||
            page?.items.contains { $0.provider == id } == true
    }

    func chooseScope(_ next: HubScope, rail: Bool = false) {
        if next == .roles && target != nil { finishPicking() }
        query = ""
        kind = nil
        ability = .all
        section = nil
        scope = next
        field = rail || (next == .roles && managesRoles) ? nil : .search
        info = false
        self.rail = rail
        browse()
    }

    func focusSearch() {
        info = false
        rail = false
        field = .search
    }

    func search(_ text: String) {
        let next = String(text.prefix(128))
        guard next != query else { return }
        query = next
        if presetMode != nil { selectPreset(filteredNames.first) }
        else { browse() }
    }

    func clearFilters() {
        query = ""
        kind = nil
        ability = .all
        browse()
    }

    func showRole(_ id: String) {
        guard target == nil else { return }
        section = nil
        row = .role(id)
        chooseScope(.roles)
    }

    func item(_ selector: String?) -> ModelCenter.Item? { page?.items.first { $0.selector == selector } }
    func item(id: String) -> ModelCenter.Item? { page?.items.first { $0.id == id } }

    func primary(_ owner: ModelCenter.Owner) -> ModelCenter.Item? {
        switch owner.type {
        case .model: item(id: owner.id)
        case .provider: nil
        case .role: item(draft.role(owner.id)?.selector)
        }
    }

    func ownerLabel(_ owner: ModelCenter.Owner) -> String {
        switch owner.type {
        case .role: ModelRoleName.label(owner.id)
        case .model: primary(owner)?.selector ?? owner.id
        case .provider: page?.items.first { $0.provider == owner.id && $0.providerPattern != nil }?.providerPattern ?? owner.id
        }
    }

    func origin(_ row: HubRow) -> ModelCenter.Item? {
        guard let owner = row.owner else { return nil }
        if let index = row.index {
            let targets = draft.targets(owner)
            guard targets.indices.contains(index) else { return nil }
            return item(id: targets[index].model)
        }
        return primary(owner)
    }

    func sources(_ owner: ModelCenter.Owner) -> Set<String> {
        let items = page?.items ?? []
        switch owner.type {
        case .provider:
            guard items.contains(where: { $0.provider == owner.id && $0.kind == "chat" }) else { return [] }
        case .model:
            guard primary(owner)?.kind == "chat" else { return [] }
        case .role:
            guard draft.role(owner.id)?.section == .chat else { return [] }
        }
        return Set(items.filter { $0.kind == "chat" && (owner.type != .role || allowed($0, role: owner.id)) }.map(\.id))
    }

    func allowed(_ model: ModelCenter.Item, role: String) -> Bool {
        if page?.roles.contains(where: { $0.id == role }) == true {
            return model.accepted?.contains(role) == true
        }
        return eligibleNew[role]?.contains(model.selector) == true
    }

    func eligible(_ model: ModelCenter.Item) -> Bool {
        switch target {
        case nil: true
        case let .assign(role): allowed(model, role: role)
        case .protect: model.kind == "chat"
        case let .backup(owner, _):
            sources(owner).contains(model.id)
        }
    }

    var modelSections: [HubSection<ModelCenter.Item>] {
        guard let results, !filtering else { return [] }
        let recent = Set(results.items.prefix(results.recent).map(\.selector))
        let items = results.items.filter { eligible($0) && ability.accepts($0) }
        if !query.isEmpty { return items.isEmpty ? [] : [.init(id: "matches", title: "搜索结果", items: items)] }
        let first = items.filter { recent.contains($0.selector) }
        var sections: [HubSection<ModelCenter.Item>] = []
        if !first.isEmpty { sections.append(.init(id: "recent", title: "最近使用", items: first)) }
        let rest = items.filter { !recent.contains($0.selector) }
        for source in rest where !sections.contains(where: { $0.id == "provider/" + source.provider }) {
            let group = rest.filter { $0.provider == source.provider }
            sections.append(.init(id: "provider/" + source.provider, title: source.providerLabel, items: group))
        }
        return sections
    }

    var roleSections: [HubSection<HubRow>] {
        var sections: [HubSection<HubRow>] = []
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let expandedRoles = managesRoles && term.isEmpty
        func expanded(_ owner: ModelCenter.Owner) -> [HubRow] {
            let main: HubRow = owner.type == .role ? .role(owner.id) : .chain(owner)
            return [main] + draft.targets(owner).indices.map { .backup(owner, $0) }
        }
        for type in [ModelCenter.Role.Section.chat, .kind] where section == nil || type == section {
            let roles = draft.roles.filter { role in
                guard role.section == type else { return false }
                if term.isEmpty { return true }
                let values = [role.id, role.title, role.selector, item(role.selector)?.title]
                return values.contains { $0?.localizedCaseInsensitiveContains(term) == true }
            }
            var rows = expandedRoles ? roles.flatMap { expanded(.init(.role, $0.id)) } : roles.map { HubRow.role($0.id) }
            if expandedRoles && (type == .kind || section == .chat) { rows.append(.newRole) }
            if !rows.isEmpty { sections.append(.init(id: type.rawValue, title: type == .chat ? "对话" : "专项", items: rows)) }
        }
        guard expandedRoles else { return sections }
        let chains = draft.chains.filter { $0.owner.type != .role }
        let modelRows = chains.flatMap { expanded($0.owner) } + [.newChain]
        sections.append(.init(id: "chains", title: "模型备用链", items: modelRows))
        return sections
    }

    var choices: [ModelCenter.Item] { modelSections.flatMap(\.items) }
    var selectedItem: ModelCenter.Item? { scope == .roles ? origin(row) : choices.first { $0.selector == selected } }
    var rows: [HubRow] { roleSections.flatMap(\.items) }

    func keepVisibleSelection() {
        if scope == .roles {
            if !rows.contains(row) { row = rows.first ?? .newRole }
        } else if !filtering, !choices.contains(where: { $0.selector == selected }) {
            selected = choices.first { $0.id == currentModel }?.selector ?? choices.first?.selector ?? ""
        }
    }

    func startPicking(_ next: HubTask, selected item: ModelCenter.Item? = nil) {
        if target == nil { returning = (scope, row, selected, query, kind, ability) }
        strip = nil
        target = next
        field = .search
        scope = .all
        rail = false
        info = false
        selected = item?.selector ?? ""
        clearFilters()
    }

    func finishPicking(_ newRow: HubRow? = nil) {
        strip = nil
        target = nil
        field = nil
        info = false
        if let newRow {
            section = nil
            kind = nil
            query = ""
            ability = .all
            row = newRow
            scope = .roles
        } else if let returning {
            (scope, row, selected, query, kind, ability) = returning
        }
        returning = nil
        browse()
    }

    func moveCursor(_ delta: Int, edge: Bool = false, paging: Bool = false) {
        func next<T: Equatable>(_ values: [T], _ current: T) -> T? {
            guard !values.isEmpty else { return nil }
            if edge { return delta < 0 ? values.first : values.last }
            let old = values.firstIndex(of: current) ?? 0
            if paging { return values[min(values.count - 1, max(0, old + delta))] }
            return values[(old + delta + values.count) % values.count]
        }
        if rail, let value = next(scopeList.filter { $0.provider.map(scopeAuthorized) != false }, scope) {
            chooseScope(value, rail: true)
        }
        else if scope == .roles { row = next(rows, row) ?? row }
        else if !filtering { selected = next(choices.map(\.selector), selected) ?? "" }
    }

    func switchTab(_ delta: Int) {
        if scope == .roles {
            let tabs: [ModelCenter.Role.Section?] = [nil, .chat, .kind]
            section = tabs[((tabs.firstIndex(of: section) ?? 0) + delta + tabs.count) % tabs.count]
            info = false
            keepVisibleSelection()
        } else {
            let tabs: [String?] = [nil] + (page?.kinds ?? [])
            kind = tabs[((tabs.firstIndex(of: kind) ?? 0) + delta + tabs.count) % tabs.count]
            browse()
        }
    }
}
