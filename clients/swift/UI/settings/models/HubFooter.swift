import SwiftUI
import OmpClient

struct HubFooter: View {
    @EnvironmentObject private var desk: ModelWorkspace
    let layout: HubLayout
    private var locked: Bool { !desk.editable }
    private var applying: Bool { desk.draft.dirty && desk.target == nil }
    private var roles: Bool { desk.scope == .roles }

    private var title: String {
        if roles {
            switch desk.row {
            case .role: return desk.selectedItem == nil ? "选择模型" : "更改模型"
            case .backup: return "替换备用"
            case .chain: return "添加备用"
            case .newRole: return "新建角色"
            case .newChain: return "新建备用链"
            }
        }
        switch desk.target {
        case .assign: return "使用此模型"
        case .protect: return "选择保护范围"
        case let .backup(_, index): return index == nil ? "添加备用" : "替换备用"
        case nil: return "分配角色"
        }
    }

    private var disabled: Bool {
        if locked || desk.filtering { return true }
        if !roles {
            guard let item = desk.selectedItem else { return true }
            return desk.target == nil && !desk.draft.roles.contains { desk.allowed(item, role: $0.id) }
        }
        switch desk.row {
        case .newChain: return desk.draft.policy == nil
        case .chain, .backup: return !desk.canAdd(desk.row.owner)
        default: return false
        }
    }

    var body: some View {
        HStack(spacing: 9) {
            if desk.assignment != nil {
                Spacer(minLength: 0)
                action("取消") { desk.cancelAssignment() }
                action("确认分配", primary: true, disabled: locked) { desk.confirmAssignment() }
            } else {
                if desk.managesRoles && roles {
                    ViewThatFits(in: .horizontal) {
                        tools(keys: true).fixedSize()
                        tools(keys: false).fixedSize()
                        ScrollView(.horizontal, showsIndicators: true) { tools(keys: false) }.frame(height: 32)
                    }
                } else if roles && !desk.rows.isEmpty && desk.canClear {
                    let custom = desk.row.owner.flatMap { desk.draft.role($0.id) }?.custom == true
                    HubAction(custom ? "移除角色" : "移除分配", disabled: locked) { desk.clear(desk.row) }
                }
                Spacer(minLength: 0)
                action("关闭") { desk.leave() }
                if !roles || !desk.rows.isEmpty {
                    action(title, primary: !applying, disabled: disabled) { desk.enter() }
                }
                if applying {
                    action("应用", primary: true, disabled: locked) { desk.apply() }
                        .help("应用待审修改 · ⌘↩")
                }
            }
        }
        .padding(.horizontal, layout.stacked ? 12 : 21)
        .frame(height: layout.short ? 54 : 65)
    }

    private func action(_ label: String, primary: Bool = false, disabled: Bool = false,
                        run: @escaping () -> Void) -> some View {
        Button(label, action: run)
            .buttonStyle(DesktopButtonStyle(palette: desk.look.palette, motion: desk.look.animatesControls,
                                             kind: primary ? .primary : .secondary, height: 36))
            .disabled(disabled).fixedSize()
    }

    private func tools(keys: Bool) -> some View {
        HStack(spacing: 2) {
            if !desk.rows.isEmpty {
                HubAction("添加备用", keyHint: keys ? "F" : nil,
                          disabled: locked || !desk.canAdd(desk.row.owner)) { desk.add(desk.row.owner) }
                if desk.canCycle, case let .role(id) = desk.row {
                    HubAction(desk.draft.rotation.contains(id) ? "退出轮换" : "加入轮换", keyHint: keys ? "C" : nil,
                              disabled: locked) { desk.toggleCycle(id) }
                }
                if desk.canThink {
                    HubAction("思考档位", keyHint: keys ? "T" : nil, disabled: locked) { desk.editEffort() }
                }
                if desk.canClear {
                    let custom = desk.row.owner.flatMap { desk.draft.role($0.id) }?.custom == true
                    let title = desk.isChain ? "删除整条" : desk.row.index != nil ? "移除备用" : custom ? "移除角色" : "恢复自动"
                    HubAction(title, keyHint: keys ? "X" : nil, disabled: locked) { desk.clear(desk.row) }
                }
            }
            HubAction("新建角色", keyHint: keys ? "N" : nil, disabled: locked) { desk.showName(save: false) }
            HubAction("保存预设", keyHint: keys ? "S" : nil, disabled: locked) { desk.showName(save: true) }
            HubAction("快捷键", keyHint: keys ? "?" : nil) { desk.present(.help) }
        }
    }
}
