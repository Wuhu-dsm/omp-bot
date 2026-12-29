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

    var welcome: Bool { selected == nil }
    var editable: Bool { welcome || (rights == .edit && active?.state != .uncertain) }
    var interruptible: Bool { connected && rights == .edit && active?.state.inFlight == true && approval == nil }

    func card(expanded: Bool) -> Card? {
        guard connected, !loading, let service else { return nil }
        if !welcome {
            if rights == .locked { return .locked }
            if rights == .observe { return .observer(false) }
            if let approval { return approval }
            if let run = active, run.state == .uncertain { return review ?? .unknown(run.id) }
        }
        return service.configured ? nil : .setup(expanded)
    }

    var placeholder: String {
        if loading { return "正在读取会话…" }
        if !connected { return "连接恢复后可以发送" }
        if !welcome && rights != .edit { return "只读会话不可输入…" }
        if active?.state == .uncertain { return "请先核对上次执行结果" }
        if waitingForReceipt { return "正在核对发送回执…" }
        if service?.stopping == true { return "服务正在停止…" }
        return welcome ? "输入你的问题…" : "输入后续问题…"
    }
}

/// The welcome tray grows down from its empty-draft origin. Reserve a row of
/// attachments and room for the menu even before the first slash is typed.
struct WelcomeLayout {
    static let minimumArtwork: CGFloat = 44
    static let popupGap: CGFloat = 8
    let trayTop, logoHeight, logoTop, limit: CGFloat

    init(height: CGFloat, head: CGFloat, floor: CGFloat, notice: CGFloat, narrow: Bool,
         scenic: Bool, shelf: CGFloat, minimumPickerBottom: CGFloat) {
        let gap: CGFloat = height <= 570 ? 8 : 14
        let logo: CGFloat = height <= 570 ? 120 : narrow ? 134 : 160
        let lift = scenic ? min(0.13 * height, max(0, 0.32 * height - 152)) : min(136, 0.15 * height) + 6
        let single: CGFloat = 133
        let block = single + gap + logo + notice
        let preferred = (floor + head - (narrow ? 22 : 0) - block - lift) / 2 + logo + gap
        let bottom = floor - max(14, notice + 6)
        let minimum = single + max(37, shelf)
        let normalTop = min(preferred.rounded(), floor - max(94, notice + 6) - minimum)
        // Keep the tray anchored from the empty draft. Short windows can use
        // some of the bottom whitespace to keep a readable brand above the picker.
        // Error notices do not move this anchor or reduce the long-draft viewport.
        let brandAndPicker = minimumPickerBottom + Self.minimumArtwork + Self.popupGap
        trayTop = max(normalTop, min(brandAndPicker, bottom - minimum))
        logoHeight = min(logo, max(0, trayTop - gap - head))
        logoTop = trayTop - gap - logoHeight
        limit = bottom - trayTop
    }
}
