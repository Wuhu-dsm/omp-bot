import SwiftUI
import OmpClient

struct HubFooter: View {
    @EnvironmentObject private var desk: ModelWorkspace
    let width: CGFloat
    private var locked: Bool { !desk.editable }
    private var applying: Bool { desk.draft.dirty && desk.target == nil }

    private var title: String {
        if desk.scope == .roles {
            switch desk.row {
            case .role: return "选择模型"
            case .backup: return "替换备用"
            case .chain: return "添加备用"
            case .newRole: return "新建角色"
            case .newChain: return "新建备用链"
            }
        }
        switch desk.target {
        case .assign: return "指定模型"
        case .protect: return "选择保护范围"
        case let .backup(_, index): return index == nil ? "添加备用" : "替换备用"
        case nil: return "分配角色"
        }
    }

    private var disabled: Bool {
        if locked || desk.filtering { return true }
        if desk.scope != .roles { return desk.selectedItem == nil }
        switch desk.row {
        case .newChain: return desk.draft.policy == nil
        case .chain, .backup: return !desk.canAdd(desk.row.owner)
        default: return false
        }
    }

    var body: some View {
        HStack(spacing: 7) {
            ViewThatFits(in: .horizontal) {
                tools(keys: true).fixedSize()
                tools(keys: false).fixedSize()
                ScrollView(.horizontal, showsIndicators: true) { tools(keys: false) }.frame(height: 32)
            }
            Spacer(minLength: 0)
            HubAction(title + " ↩", primary: !applying, disabled: disabled) { desk.enter() }
            if applying {
                HubAction("应用", primary: true, disabled: locked) { desk.apply() }
                    .help("应用待审修改 · ⌘↩")
            }
        }
        .padding(.horizontal, width < 700 ? 14 : 20)
        .frame(height: width < 700 ? 52 : 60)
    }

    private func tools(keys: Bool) -> some View {
        HStack(spacing: 2) {
            if desk.target != nil {
                HubAction("返回上一步", keyHint: keys ? "Esc" : nil) { desk.finishPicking() }
            } else if desk.scope == .roles {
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
                HubAction("新建角色", keyHint: keys ? "N" : nil, disabled: locked) { desk.showName(save: false) }
                HubAction("保存预设", keyHint: keys ? "S" : nil, disabled: locked) { desk.showName(save: true) }
            } else {
                HubAction("管理角色", keyHint: keys ? "⌥ R" : nil) { desk.chooseScope(.roles) }
                HubAction("搜索", keyHint: keys ? "⌘ F" : nil) { desk.focusSearch() }
            }
            if desk.target == nil {
                HubAction("快捷键", keyHint: keys ? "?" : nil) { desk.present(.help) }
            }
        }
    }
}
