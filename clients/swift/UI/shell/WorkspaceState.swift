import Foundation
import OmpClient

struct WorkspaceState {
    var selected: String?
    var connected = false
    var loading = false
    var service: ServiceInfo?
    var active: Run?
    var rights = Access.observe
    var canSend = false
    var approval: Card?
    var review: Card?
    var focused = false
    var canApprove = false
    var waitingForReceipt = false
    var unsent = false

    // Presentation only. All access decisions use the actual selection.
    var welcome: Bool { selected == nil || unsent }
    var editable: Bool { selected == nil || (rights == .edit && active?.state != .uncertain) }
    var interruptible: Bool { connected && rights == .edit && active?.state.inFlight == true && approval == nil }

    func card(expanded: Bool) -> Card? {
        guard connected, !loading, let service else { return nil }
        if selected != nil {
            if rights == .locked { return .locked }
            if rights == .observe {
                if waitingForReceipt || active?.state == .uncertain || review != nil || service.stopping { return .checking }
                return .observer(false)
            }
            if let approval { return approval }
            if let run = active, run.state == .uncertain { return review ?? .unknown(run.id) }
        }
        return service.configured ? nil : .setup(expanded)
    }

    var portrait: NianGaoPose {
        if welcome { return .wave }
        if loading || waitingForReceipt { return .think }
        guard connected, approval == nil, review == nil else { return .idle }
        if active?.state == .running { return .work }
        if active?.state == .preparing || active?.state == .queued { return .think }
        return .idle
    }

    var placeholder: String {
        if loading { return "正在读取会话…" }
        if !connected { return "连接恢复后可以发送" }
        if selected != nil && rights != .edit { return "只读会话不可输入…" }
        if active?.state == .uncertain { return "请先核对上次执行结果" }
        if waitingForReceipt { return "正在核对发送回执…" }
        if service?.stopping == true { return "服务正在停止…" }
        return active?.state.inFlight == true ? "还想补充什么？" : "想让年糕做点什么？"
    }
}

/// Reserve a stable origin for the first draft. Long input grows downwards;
/// completion rows claim space above it, before the greeting or portrait.
struct WelcomeLayout {
    static let minimumArtwork: CGFloat = 44
    static let popupGap: CGFloat = 8
    let trayTop, diameter, headingSize, headingGap, limit, starterGap: CGFloat

    init(height: CGFloat, top: CGFloat, floor: CGFloat, notice: CGFloat, shelf: CGFloat,
         minimumPickerBottom: CGFloat) {
        let short = height < 586
        let size = height <= 485 ? 76 : short ? min(104, max(88, height * 0.19)) : min(128, max(96, height * 0.16))
        diameter = (size / 2).rounded() * 2
        headingSize = short ? 22 : min(34, max(25, (height * 0.035).rounded()))
        headingGap = (headingSize * 1.4).rounded() + (short ? 28 : 44)
        let lift = short ? height * 0.02 : min(70, height * 0.08)
        let single = Composer.mainHeight
        starterGap = short ? 12 : 22
        let lower = notice > 0 ? floor - notice : height - starterGap - 36
        let preferred = (lower + top + diameter + headingGap - single - lift) / 2
        let bottom = floor - notice - (short ? 10 : 16)
        let latest = bottom - single - shelf
        let roomForPicker = minimumPickerBottom + Self.minimumArtwork + Self.popupGap
        // Keep a usable viewport even in a 480 pt window. Setup can take up
        // most of that reserve, so the first draft and actual shelf win.
        let anchor = min(preferred.rounded(), bottom - single - 68)
        trayTop = min(latest, max(anchor, roomForPicker))
        limit = bottom - trayTop
    }
}

extension Workspace {
    func dismissInvalidPanels(for value: WorkspaceState, switched: Bool, lostFocus: Bool) {
        let blocked = value.approval != nil || value.review != nil
        let lostContext = switched || !value.editable || !value.connected
        if lostContext || blocked || lostFocus { completions.dismiss() }
        if lostContext || lostFocus || state.approval != value.approval || state.review != value.review {
            composerPopup?.close(restore: false)
        }
        if let panel = settingsPanel, !value.connected || blocked ||
            !panel.claiming && (switched || state.editable && !value.editable) {
            panel.close(focus: false)
        }
        if switched || !value.canSend || !value.editable || lostFocus {
            sessionSheet?.close(focus: false)
            quickPicker?.close(focusInput: false)
        }
        let historyUnavailable = !value.editable && shortcuts?.page == .history
        let branchesUnavailable = (!value.canSend || !value.connected) && shortcuts?.page == .branches
        if switched || blocked || historyUnavailable || branchesUnavailable { closeShortcuts(focus: false) }
        if switched || blocked {
            status.closeUsage(restoreFocus: false)
            reading.close(focus: false)
            aside.close(focus: false)
        }
    }
}
