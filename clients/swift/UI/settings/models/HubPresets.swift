import Foundation
import OmpClient

extension ModelWorkspace {
    var filteredNames: [String] {
        let all = presetMode == .clear ? [""] : draft.names + (presetMode == .delete || draft.names.isEmpty ? [] : [""])
        return query.isEmpty ? all : all.filter { presetLabel($0).localizedCaseInsensitiveContains(query) }
    }

    func presetLabel(_ id: String) -> String { id.isEmpty ? "不使用预设" : id }

    var previewed: HubPreset? {
        filteredNames.contains(previewName) ? previews[previewName] : nil
    }

    func preparePreset() {
        guard let mode = presetMode else { return }
        if mode == .save { field = .name; return }
        field = .search
        if !requestedName.isEmpty && !draft.names.contains(requestedName) {
            message = "找不到此预设，原选择已保留"
            query = requestedName
            return
        }
        let value = mode == .clear ? "" : requestedName.isEmpty ? draft.group : requestedName
        let initial = value.flatMap { filteredNames.contains($0) ? $0 : nil } ?? filteredNames.first
        selectPreset(initial)
    }

    func selectPreset(_ value: String?) {
        stopBrowsing()
        message = nil
        guard let value else { previewName = ""; return }
        preview(value)
    }

    func movePreset(_ delta: Int) {
        let list = filteredNames
        guard !list.isEmpty else { return }
        let i = list.firstIndex(of: previewName) ?? 0
        selectPreset(list[(i + delta + list.count) % list.count])
    }

    func stepPreset(_ delta: Int) {
        guard editable else { return }
        let names = draft.names
        guard !names.isEmpty else {
            message = "还没有预设，按 S 保存当前角色组"
            return
        }
        let current = lastPreset ?? draft.group
        let next = current.flatMap { names.firstIndex(of: $0) }.map { ($0 + delta + names.count) % names.count }
        let id = names[next ?? (delta > 0 ? 0 : names.count - 1)]
        lastPreset = id
        preview(id, then: true)
    }

    func requestSwitch(_ preset: HubPreset) {
        guard editable else { return }
        guard preset.available else {
            message = "此预设的默认模型不可用，原选择已保留"
            return
        }
        if draft.modified {
            present(.confirm(.use(preset)))
        } else { useGroup(preset) }
    }

    private func useGroup(_ preset: HubPreset) {
        strip = nil
        message = nil
        draft.use(preset)
        lastPreset = preset.id
        if presetMode != nil {
            if draft.dirty { apply() } else { context.close() }
        } else {
            field = nil
            keepVisibleSelection()
        }
    }

    func showName(save: Bool) {
        guard editable else { return }
        name = save ? draft.group ?? "" : ""
        if presetMode != nil {
            stopBrowsing()
            info = false
            message = nil
            presetMode = .save
            field = .name
        } else { present(.name(save: save)) }
    }

    var validName: Bool { name.wholeMatch(of: /[A-Za-z][A-Za-z0-9_-]{0,63}/) != nil }

    func nameProblem(save: Bool) -> String? {
        if !validName { return "以英文字母开头，仅限英文字母、数字、短横线和下划线，最多 64 个字符。" }
        if save {
            if draft.names.contains(name) && !draft.personal.contains(name) { return "工作区预设只读，请使用其他名称" }
            if !draft.names.contains(name) && draft.names.count >= 128 { return "预设数量已达上限" }
        } else {
            if draft.role(name) != nil { return "此角色已存在" }
            if draft.roles.count >= 256 { return "角色数量已达上限" }
        }
        return nil
    }

    func submitName(save: Bool) {
        guard editable else { return }
        if let problem = nameProblem(save: save) { message = problem; return }
        if save {
            if draft.personal.contains(name) { present(.confirm(.replace(name))) }
            else { saveGroup(name) }
        } else { startPicking(.assign(name)) }
    }

    private func saveGroup(_ id: String) {
        strip = nil
        field = nil
        previews[id] = HubPreset(id, draft: draft)
        draft.save(id)
        lastPreset = id
        if presetMode != nil { apply() }
    }

    func removePreset(_ id: String) {
        guard editable, draft.personal.contains(id) else { return }
        present(.confirm(.delete(id)))
        // Deleting the active group exits it first. Resolve the destination
        // without moving the menu cursor or guessing a replacement model.
        if draft.group == id { readPreset("") }
    }

    func canConfirm(_ action: HubConfirm) -> Bool {
        if case .discard = action { return !saving }
        if case let .delete(id) = action, draft.group == id {
            return editable && !previewBusy && previews[""]?.available == true
        }
        return editable
    }

    func activatePreset() {
        guard editable else { return }
        if presetMode == .save { submitName(save: true); return }
        guard let preset = previewed, !previewBusy else { return }
        if presetMode == .delete { removePreset(preset.id) }
        else { requestSwitch(preset) }
    }

    func confirm(_ action: HubConfirm) {
        guard canConfirm(action) else { return }
        if case .discard = action { context.close(); return }
        strip = nil
        switch action {
        case .discard: break
        case let .removeRole(name): removeRole(name)
        case let .removeChain(owner):
            draft.setTargets([], for: owner)
            row = owner.type == .role ? .role(owner.id) : .newChain
        case let .delete(id):
            if draft.group == id {
                guard let base = previews[""] else { return }
                draft.use(base)
                keepVisibleSelection()
            }
            draft.delete(id)
            lastPreset = nil
            if presetMode != nil { apply() }
        case let .replace(id): saveGroup(id)
        case let .use(group): useGroup(group)
        case .capacity: apply(confirmed: true)
        }
    }

    func returnToPresets() {
        query = ""
        info = false
        presetMode = .choose
        field = .search
        selectPreset(draft.group ?? filteredNames.first)
    }

    func cancelOverlay() {
        let previous = strip
        strip = nil
        message = nil
        field = nil
        stopBrowsing()
        switch previous {
        case let .effort(_, .assign(id), _, true) where target != nil: finishPicking(.role(id))
        case .confirm(.replace):
            if presetMode == nil { present(.name(save: true)) }
            else { field = .name }
        case .confirm(.capacity) where presetMode != nil:
            draft = ModelDraft(page)
            if presetMode == .save { field = .name }
            else { field = .search; selectPreset(previewName) }
        case .confirm(.delete), .confirm(.use):
            if presetMode == nil { present(.groups) }
            else { field = .search }
        default: break
        }
    }

    func leave() {
        guard !saving else { return }
        if strip != nil { cancelOverlay() }
        else if target != nil { finishPicking() }
        else if presetMode == nil && draft.dirty && !stale { present(.confirm(.discard)) }
        else { context.close() }
    }
}
