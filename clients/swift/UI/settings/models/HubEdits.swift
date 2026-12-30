import OmpClient

enum HubOption {
    case assign(String, held: Bool), protect(ModelCenter.Owner), appendDefault
    case level(String?), preset(String)
}

struct HubChoice {
    let value: HubOption
    let title: String
    var hint = ""
    var held = false
    var disabled = false
    var preset: String? { if case .preset(let id) = value { return id }; return nil }
}

extension ModelWorkspace {
    private func fallbackLevels(_ item: ModelCenter.Item) -> [String] {
        item.levels.filter { $0 != "auto" }
    }

    var stripChoices: [HubChoice] {
        switch strip {
        case let .assign(model, protect):
            var chips: [HubChoice] = []
            if !protect {
                for role in draft.roles where allowed(model, role: role.id) {
                    let held = !role.automatic && model.selector == role.selector
                    chips.append(.init(value: .assign(role.id, held: held), title: role.title,
                                       hint: (held ? "取消指定 " : "指定给 ") + role.id, held: held))
                }
            }
            if model.kind == "chat" {
                let owners = [ModelCenter.Owner(.model, model.id), .init(.provider, model.provider)]
                for owner in owners {
                    let locked = !canAdd(owner)
                    let hint = locked ? "此范围没有获准的备用模型" :
                        owner.type == .model ? "仅保护此模型" : "保护此供应商下的获准模型"
                    chips.append(.init(value: .protect(owner), title: "为 \(ownerLabel(owner)) 设置备用",
                                       hint: hint, disabled: locked))
                }
                if !protect && allowed(model, role: "default") {
                    let reason = backupError(.init(.role, "default"), nil, model, nil)
                    chips.append(.init(value: .appendDefault, title: "加入默认备用链",
                                       hint: reason ?? "追加到默认角色的备用链", disabled: reason != nil))
                }
            }
            return chips
        case let .effort(model, purpose, current, _):
            var levels: [String?] = [nil]
            if case .backup = purpose { levels += fallbackLevels(model) }
            else { levels += model.levels }
            return levels.map { level in
                var reason: String?
                if case let .backup(key, index) = purpose {
                    reason = backupError(key, index, model, level)
                }
                return HubChoice(value: .level(level), title: ModelRoleName.effort(level),
                                 hint: reason ?? ModelRoleName.effort(level), held: current == level, disabled: reason != nil)
            }
        case .groups:
            return (draft.names + [""]).map { id in
                let title = id.isEmpty ? "不使用预设" : id
                let unavailable = previews[id]?.available == false
                let label = id.isEmpty ? "恢复配置中的角色" : draft.personal.contains(id) ? "个人预设" : "工作区 · 只读"
                return HubChoice(value: .preset(id), title: title, hint: unavailable ? "当前无权限" : label,
                                 held: !draft.modified && (draft.group ?? "") == id, disabled: unavailable)
            }
        default: return []
        }
    }

    func present(_ next: HubStrip) {
        stopBrowsing()
        field = nil
        message = nil
        strip = next
        let items = stripChoices
        cursor = items.firstIndex { $0.held && !$0.disabled } ?? items.firstIndex { !$0.disabled } ?? 0
        if case .name = next { field = .name }
        if case .groups = next, items.indices.contains(cursor), let name = items[cursor].preset { preview(name) }
    }

    func stepStrip(_ direction: Int) {
        let entries = stripChoices
        guard !entries.isEmpty else { return }
        for _ in entries {
            cursor = (cursor + entries.count + direction) % entries.count
            if !entries[cursor].disabled {
                if let name = entries[cursor].preset { preview(name) }
                return
            }
        }
    }

    func chooseChip(_ index: Int) {
        let items = stripChoices
        guard editable, items.indices.contains(index), !items[index].disabled else { return }
        switch (strip, items[index].value) {
        case let (.assign(model, _), .assign(role, held)):
            if held { clear(.role(role)) }
            else { assign(role, model) }
        case let (.assign, .protect(owner)):
            add(owner)
        case let (.assign(model, _), .appendDefault):
            backup(.init(.role, "default"), nil, model, nil)
        case let (.effort(model, .assign(role), _, _), .level(value)):
            draft.assign(role, model: model, effort: value)
            strip = nil
            if target != nil { finishPicking(.role(role)) }
        case let (.effort(model, .backup(owner, i), _, _), .level(level)):
            backup(owner, i, model, level)
        case let (.groups, .preset(id)): preview(id, then: true)
        default: break
        }
    }

    func canAdd(_ owner: ModelCenter.Owner?) -> Bool {
        guard let owner, draft.targets(owner).count < 32 else { return false }
        return !sources(owner).isEmpty
    }

    var canCycle: Bool {
        if case let .role(id) = row { return draft.role(id)?.section == .chat }
        return false
    }
    var canThink: Bool { row.owner != nil && selectedItem?.levels.isEmpty == false && !isChain }
    var isChain: Bool { if case .chain = row { return true }; return false }
    var canClear: Bool {
        switch row {
        case let .role(id): draft.role(id)?.automatic == false
        case .chain, .backup: true
        default: false
        }
    }

    func assign(_ role: String, _ model: ModelCenter.Item) {
        guard editable, allowed(model, role: role) else { return }
        let current = draft.role(role)
        let effort = current?.automatic == false && model.levels.contains(current?.effort ?? "") ? current?.effort : nil
        draft.assign(role, model: model, effort: effort)
        if !model.levels.isEmpty {
            present(.effort(model, .assign(role), current: effort, assigned: true))
        } else if target != nil {
            finishPicking(.role(role))
        } else { strip = nil }
    }

    func editEffort() {
        guard editable, canThink, let item = selectedItem else { return }
        switch row {
        case let .role(id):
            present(.effort(item, .assign(id), current: draft.role(id)?.effort, assigned: false))
        case let .backup(owner, index):
            let targets = draft.targets(owner)
            guard targets.indices.contains(index) else { return }
            present(.effort(item, .backup(owner, index), current: targets[index].effort, assigned: false))
        default: break
        }
    }

    func backupError(_ owner: ModelCenter.Owner, _ index: Int?, _ model: ModelCenter.Item, _ level: String?) -> String? {
        guard sources(owner).contains(model.id) else { return "没有此备用目标的授权" }
        let values = draft.targets(owner)
        if index == nil && values.count >= 32 { return "此备用链已满" }
        let entry = ModelCenter.Target(model.id, effort: level)
        if values.indices.contains(where: { $0 != index && values[$0] == entry }) { return "链中已有相同模型和档位" }
        return nil
    }

    func add(_ owner: ModelCenter.Owner?) {
        guard editable else { return }
        if owner == nil && row == .newChain { startPicking(.protect); return }
        guard let owner, canAdd(owner) else {
            message = "当前项没有获准的备用模型"
            return
        }
        startPicking(.backup(owner, nil))
    }

    func backup(_ owner: ModelCenter.Owner, _ index: Int?, _ model: ModelCenter.Item, _ level: String?) {
        guard editable else { return }
        if let reason = backupError(owner, index, model, level) { message = reason; return }
        var values = draft.targets(owner)
        let next = ModelCenter.Target(model.id, effort: level)
        if let index {
            guard values.indices.contains(index) else { return }
            values[index] = next
        } else { values.append(next) }
        draft.setTargets(values, for: owner)
        finishPicking(.backup(owner, index ?? values.count - 1))
    }

    func setPolicy(_ enabled: Bool) {
        guard editable else { return }
        draft.setPolicy(enabled)
    }

    func toggleCycle(_ id: String) {
        guard editable, draft.role(id)?.section == .chat else { return }
        var next = draft.rotation
        if let i = next.firstIndex(of: id) { next.remove(at: i) }
        else if next.count < 128 { next.append(id) }
        draft.setOrder(next)
    }

    func move(_ entry: HubRow, _ delta: Int) {
        guard editable, delta == -1 || delta == 1 else { return }
        switch entry {
        case let .backup(owner, i):
            var values = draft.targets(owner)
            guard values.indices.contains(i), values.indices.contains(i + delta) else { return }
            values.swapAt(i, i + delta)
            draft.setTargets(values, for: owner)
            row = .backup(owner, i + delta)
        case let .role(id):
            var order = draft.rotation
            guard let i = order.firstIndex(of: id), order.indices.contains(i + delta) else { return }
            order.swapAt(i, i + delta)
            draft.setOrder(order)
        default: break
        }
    }

    func clear(_ entry: HubRow) {
        guard editable else { return }
        strip = nil
        switch entry {
        case let .backup(owner, i):
            var values = draft.targets(owner)
            guard values.indices.contains(i) else { return }
            values.remove(at: i)
            draft.setTargets(values, for: owner)
            if values.isEmpty { row = owner.type == .role ? .role(owner.id) : .newChain }
            else { row = .backup(owner, min(i, values.count - 1)) }
        case let .chain(owner):
            present(.confirm(.removeChain(owner)))
        case let .role(name):
            if draft.role(name)?.custom == true {
                if draft.rotation.contains(name) || !draft.targets(.init(.role, name)).isEmpty {
                    present(.confirm(.removeRole(name)))
                } else { removeRole(name) }
            } else { draft.assign(name, model: nil, effort: nil) }
        default: break
        }
    }

    func removeRole(_ name: String) {
        guard editable else { return }
        draft.removeCustom(name)
        keepVisibleSelection()
    }

    func enter() {
        guard editable, !filtering else { return }
        if scope == .roles {
            switch row {
            case let .role(name): startPicking(.assign(name), selected: selectedItem)
            case let .backup(owner, index): startPicking(.backup(owner, index), selected: selectedItem)
            case let .chain(owner): add(owner)
            case .newRole: showName(save: false)
            case .newChain: startPicking(.protect)
            }
        } else if let item = selectedItem {
            switch target {
            case nil: present(.assign(item, protect: false))
            case .protect: present(.assign(item, protect: true))
            case let .assign(role): assign(role, item)
            case let .backup(owner, i):
                var level: String?
                let values = draft.targets(owner)
                if let i, values.indices.contains(i), values[i].model == item.id { level = values[i].effort }
                if let reason = backupError(owner, i, item, level) {
                    if fallbackLevels(item).contains(where: { backupError(owner, i, item, $0) == nil }) {
                        present(.effort(item, .backup(owner, i), current: level, assigned: false))
                    } else { message = reason }
                } else { backup(owner, i, item, level) }
            }
        }
    }
}
