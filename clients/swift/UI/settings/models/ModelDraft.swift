import Foundation
import OmpClient

struct HubRole: Identifiable, Equatable {
    let id: String
    let section: ModelCenter.Role.Section
    var automatic: Bool
    let custom: Bool
    var selector, effort: String?

    init(_ value: ModelCenter.Role) {
        id = value.id
        section = value.section
        automatic = value.automatic
        custom = value.custom == true
        selector = value.selector
        effort = value.effort
    }

    init(_ id: String, section: ModelCenter.Role.Section = .chat, model: ModelCenter.Item?,
         effort: String? = nil, custom: Bool = false) {
        self.id = id
        self.section = section
        self.custom = custom
        automatic = model == nil
        selector = model?.selector
        self.effort = effort
    }

    var title: String { ModelRoleName.label(id) }
}

struct HubPreset: Identifiable, Equatable {
    let id: String
    let available: Bool
    let effort: String?
    let roles: [HubRole]

    init(_ detail: ModelCenter.Preset) {
        id = detail.id
        available = detail.available
        effort = detail.effort
        roles = detail.roles.map(HubRole.init)
    }

    init(_ id: String, draft: ModelDraft) {
        self.id = id
        available = true
        effort = draft.defaultEffort
        roles = draft.roles
    }
}

struct HubChain: Identifiable, Equatable {
    let owner: ModelCenter.Owner
    var targets: [ModelCenter.Target]
    var id: String { HubRow.chain(owner).id }
}

/// A reviewable sequence of public edits. No SDK settings or selectors are serialized here.
struct ModelDraft {
    fileprivate(set) var roles = [HubRole]()
    fileprivate(set) var rotation = [String]()
    fileprivate(set) var chains = [HubChain]()
    fileprivate(set) var policy: Bool?
    fileprivate(set) var names = [String]()
    fileprivate(set) var personal = Set<String>()
    fileprivate(set) var group: String?
    fileprivate(set) var modified = false
    fileprivate(set) var defaultEffort: String?
    fileprivate(set) var edits = [ModelChange]()
    private var initialRotation = [String]()
    private var originalNames = Set<String>()
    private var initialChains = [HubChain]()
    private var initialPolicy: Bool?
    private var assignedNames = Set<String>()
    private var modifiedInitially = false

    init(_ page: ModelCenter? = nil) {
        guard let page else { return }
        roles = page.roles.map(HubRole.init)
        rotation = page.roles.compactMap { row in row.cycle.map { ($0, row.id) } }
            .sorted { $0.0 < $1.0 }.map(\.1)
        chains = page.chains.map { HubChain(owner: $0.owner, targets: $0.targets) }
        policy = page.fallbackEnabled
        names = page.presets
        personal = Set(page.deletable)
        group = page.modified ?? page.active
        modified = page.modified != nil
        assignedNames = Set(roles.map(\.id))
        modifiedInitially = modified
        initialRotation = rotation
        originalNames = assignedNames
        initialChains = chains
        initialPolicy = policy
    }

    func role(_ id: String) -> HubRole? { roles.first { $0.id == id } }

    func targets(_ owner: ModelCenter.Owner) -> [ModelCenter.Target] {
        chains.first { $0.owner == owner }?.targets ?? []
    }

    var dirty: Bool { !edits.isEmpty }

    mutating func assign(_ name: String, model: ModelCenter.Item?, effort: String?) {
        let old = role(name)
        guard !(model == nil && (old == nil || old?.automatic == true)) else { return }
        let next = HubRole(name, section: old?.section ?? .chat, model: model, effort: effort, custom: old?.custom ?? true)
        guard next != old else { return }
        if let index = roles.firstIndex(where: { $0.id == name }) {
            roles[index] = next
        } else {
            roles.insert(next, at: roles.firstIndex(where: { $0.section == .kind }) ?? roles.count)
        }
        if case .assign(let last, _, _) = edits.last, last == name {
            edits.removeLast()
        }
        edits.append(.assign(name, model: model?.id, effort: effort))
        modified = true
    }

    mutating func removeCustom(_ name: String) {
        guard role(name)?.custom == true else { return }
        let start = afterLastSwitch
        let kept = edits[start...].filter { if case .assign(let id, _, _) = $0 { return id != name }; return true }
        edits.replaceSubrange(start..., with: kept)
        setTargets([], for: .init(.role, name))
        setOrder(rotation.filter { $0 != name })
        if assignedNames.contains(name) {
            edits.append(.assign(name))
            modified = true
        } else {
            modified = modifiedInitially || kept.contains { if case .assign = $0 { return true }; return false }
        }
        roles.removeAll { $0.id == name }
    }

    private var afterLastSwitch: Int {
        edits.lastIndex { if case .use = $0 { return true }; return false }.map { $0 + 1 } ?? 0
    }

    mutating func setOrder(_ next: [String]) {
        guard rotation != next else { return }
        rotation = next
        let start = afterLastSwitch
        let keep = edits[start...].filter { if case .order = $0 { return false }; return true }
        edits.replaceSubrange(start..., with: keep)
        if next != initialRotation { edits.append(.order(next)) }
    }

    mutating func setTargets(_ next: [ModelCenter.Target], for owner: ModelCenter.Owner) {
        guard next != targets(owner) else { return }
        if let index = chains.firstIndex(where: { $0.owner == owner }) {
            if next.isEmpty { chains.remove(at: index) }
            else { chains[index].targets = next }
        } else if !next.isEmpty {
            chains.append(HubChain(owner: owner, targets: next))
        }
        edits.removeAll { if case .fallback(let key, _) = $0 { return key == owner }; return false }
        let before = initialChains.first { $0.owner == owner }?.targets ?? []
        if next != before { edits.append(.fallback(owner, targets: next)) }
    }

    mutating func setPolicy(_ enabled: Bool) {
        guard let old = policy, old != enabled else { return }
        policy = enabled
        edits.removeAll { if case .policy = $0 { return true }; return false }
        if enabled != initialPolicy { edits.append(.policy(enabled)) }
    }

    mutating func use(_ preset: HubPreset) {
        let id = preset.id.isEmpty ? nil : preset.id
        if group == id && !modified && id != nil { return }
        keepDependencies()
        edits.append(.use(id))
        initialRotation = rotation
        group = id
        modified = false
        defaultEffort = preset.effort
        // The SDK includes rotation-only roles even after the preset drops their assignment.
        let carried = roles.filter { old in
            old.custom && rotation.contains(old.id) && !preset.roles.contains { $0.id == old.id }
        }
        roles = preset.roles
        let offset = roles.firstIndex { $0.section == .kind } ?? roles.count
        roles.insert(contentsOf: carried.map { HubRole($0.id, section: $0.section, model: nil, custom: true) }, at: offset)
        assignedNames = Set(roles.map(\.id))
        modifiedInitially = false
    }

    // A shared edit may rely on a newly declared role or on the model
    // assigned to it. Keep those prerequisites before the final SDK switch.
    private mutating func keepDependencies() {
        let lastSave = edits.lastIndex { if case .save = $0 { return true }; return false }
        let start = lastSave.map { $0 + 1 } ?? 0
        var required = Set<String>()
        var keep = [ModelChange]()
        for edit in edits[start...].reversed() {
            switch edit {
            case let .order(names): required.formUnion(names.filter { !originalNames.contains($0) })
            case let .fallback(owner, _) where owner.type == .role: required.insert(owner.id)
            case let .assign(role, _, _):
                guard required.remove(role) != nil else { continue }
            case .use:
                guard !required.isEmpty else { continue }
                required.removeAll()
            default: break
            }
            keep.append(edit)
        }
        edits.replaceSubrange(start..., with: keep.reversed())
    }

    mutating func save(_ name: String) {
        guard !names.contains(name) || personal.contains(name) else { return }
        edits.append(.save(name, overwrite: personal.contains(name)))
        edits.append(.use(name))
        initialRotation = rotation
        if !names.contains(name) {
            names.append(name)
            names.sort { $0.localizedStandardCompare($1) == .orderedAscending }
        }
        personal.insert(name)
        assignedNames = Set(roles.map(\.id))
        modifiedInitially = false
        group = name
        modified = false
    }

    mutating func delete(_ name: String) {
        guard group != name, personal.remove(name) != nil else { return }
        names.removeAll { $0 == name }
        edits.append(.delete(name))
    }
}

enum HubRow: Identifiable, Equatable {
    case role(String), chain(ModelCenter.Owner), backup(ModelCenter.Owner, Int), newRole, newChain

    var id: String {
        switch self {
        case let .role(id): "role/" + id
        case let .chain(owner): owner.type.rawValue + "/" + owner.id
        case let .backup(owner, index): HubRow.chain(owner).id + "#" + String(index)
        case .newRole: "+role"
        case .newChain: "+chain"
        }
    }

    var owner: ModelCenter.Owner? {
        switch self {
        case let .role(id): .init(.role, id)
        case let .chain(owner), let .backup(owner, _): owner
        default: nil
        }
    }

    var index: Int? {
        if case let .backup(_, index) = self { return index }
        return nil
    }
}

extension ModelCenter.Item {
    var providerLabel: String { ModelRoleName.provider(provider, displayName: providerTitle) }
}
