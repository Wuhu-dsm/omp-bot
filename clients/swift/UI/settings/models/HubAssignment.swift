import SwiftUI
import OmpClient

/// Deliberately separate from the reviewable ModelDraft. Browsing roles and
/// moving the slider must be reversible, including when changing a role's model.
struct HubAssignment {
    let model: ModelCenter.Item
    let roles: [HubRole]
    let fixed: Bool
    private(set) var selected: HubRole
    var effort: String?
    var levels: [String?] { [nil] + model.levels }

    init?(model: ModelCenter.Item, roles: [HubRole], fixed: Bool) {
        guard let first = roles.first else { return nil }
        self.model = model
        self.roles = roles
        self.fixed = fixed
        selected = first
        select(first)
    }

    mutating func select(_ role: HubRole) {
        selected = role
        effort = !role.automatic && model.levels.contains(role.effort ?? "") ? role.effort : nil
    }

    mutating func move(_ delta: Int) {
        guard let i = roles.firstIndex(of: selected), roles.indices.contains(i + delta) else { return }
        select(roles[i + delta])
    }

    mutating func adjust(_ delta: Int) {
        let options = levels
        guard let i = options.firstIndex(of: effort), options.indices.contains(i + delta) else { return }
        effort = options[i + delta]
    }
}

extension ModelWorkspace {
    func prepareAssignment(_ model: ModelCenter.Item, role: String? = nil) {
        let candidates: [HubRole]
        if let role {
            guard allowed(model, role: role) else { return }
            candidates = [draft.role(role) ?? HubRole(role, model: nil, custom: true)]
        } else {
            candidates = draft.roles.filter { allowed(model, role: $0.id) }
        }
        guard let pending = HubAssignment(model: model, roles: candidates, fixed: role != nil) else { return }
        field = nil
        rail = false
        message = nil
        assignment = pending
    }

    func cancelAssignment() {
        assignment = nil
        field = .search
    }

    func confirmAssignment() {
        guard let pending = assignment, editable else { return }
        let id = pending.selected.id
        draft.assign(id, model: pending.model, effort: pending.effort)
        assignment = nil
        if pending.fixed { finishPicking(.role(id)) }
        else { field = .search }
    }
}

struct HubAssignmentPane: View {
    @EnvironmentObject private var desk: ModelWorkspace
    let task: HubAssignment
    let short: Bool
    @Namespace private var highlight
    private var p: Palette { desk.look.palette }

    var body: some View {
        VStack(alignment: .leading, spacing: short ? 7 : 14) {
            HStack(spacing: 7) {
                HubAction("返回", icon: "arrow.left", iconOnly: true) { desk.cancelAssignment() }
                Text("分配角色").font(.desktop(.title, size: 17))
            }
            .padding(.leading, -5)
            HStack(spacing: 9) {
                ProviderMark(id: task.model.provider, size: 22, look: desk.look)
                VStack(alignment: .leading, spacing: 3) {
                    Text(task.model.title).font(.desktop(.bodyStrong))
                    if !short {
                        Text(task.model.providerLabel)
                            .font(.desktop(.caption)).foregroundStyle(Color(nsColor: p.muted))
                    }
                }
                .lineLimit(1).truncationMode(.middle)
            }
            .help(task.model.selector)
            .padding(.leading, 8)
            if task.fixed {
                Text(task.selected.title).font(.desktop(.bodyStrong)).lineLimit(1).truncationMode(.middle)
                    .padding(.horizontal, 15).frame(maxWidth: .infinity, minHeight: short ? 32 : 44, alignment: .leading)
                    .background(Color(nsColor: p.hover), in: RoundedRectangle(cornerRadius: 15))
                Spacer(minLength: 0)
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(spacing: 1) {
                            ForEach(task.roles) { role in roleButton(role).id(role.id) }
                        }
                        .animation(desk.look.animatesControls ? DesktopMotion.selection : nil, value: task.selected.id)
                    }
                    .hubObserve(task.selected.id) { proxy.scrollTo($0) }
                }
            }
            if !task.model.levels.isEmpty {
                Divider()
                HStack(spacing: 8) {
                    Image(systemName: "brain").font(.desktop(.title)).foregroundStyle(Color(nsColor: p.muted))
                    Text("思考强度").fixedSize()
                    EffortTrack(levels: task.levels, value: task.effort, palette: p, motion: desk.look.animatesControls) {
                        desk.assignment?.effort = $0
                    }
                    .frame(height: 24)
                    .accessibilityLabel("思考强度")
                    .accessibilityValue(ModelRoleName.effort(task.effort))
                    Text(ModelRoleName.effort(task.effort))
                        .font(.desktop(.captionStrong)).frame(minWidth: 34, alignment: .leading).lineLimit(1)
                }
            }
            if let previous = desk.item(task.selected.selector), previous.selector != task.model.selector {
                Text("将替换 " + previous.title)
                    .font(.desktop(.caption)).foregroundStyle(Color(nsColor: p.muted))
                    .lineLimit(1).truncationMode(.middle).help(previous.selector)
            }
        }
        .padding(short ? 12 : 20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color(nsColor: p.dark ? p.dialog : p.panel))
    }

    private func roleButton(_ role: HubRole) -> some View {
        let selected = role.id == task.selected.id
        let held = !role.automatic && role.selector == task.model.selector
        return Button {
            if !selected { desk.assignment?.select(role) }
        } label: {
            HStack(spacing: 9) {
                Text(role.title).font(.desktop(.labelStrong, size: 13.5)).layoutPriority(1)
                Spacer(minLength: 0)
                Text(desk.item(role.selector)?.title ?? "未分配")
                    .font(.desktop(.caption)).foregroundStyle(Color(nsColor: p.muted))
                if selected { HubCheck() }
            }
            .lineLimit(1).truncationMode(.middle)
            .padding(.horizontal, 10).frame(height: 36)
            .background(HubHighlight(active: selected, namespace: highlight))
        }
        .buttonStyle(DesktopPress(motion: desk.look.animatesControls, palette: p))
        .accessibilityValue(held ? "已选用" : "")
        .accessibilityAddTraits(selected ? .isSelected : [])
        .help(role.title)
    }
}
