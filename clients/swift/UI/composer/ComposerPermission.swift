import OmpClient

/// The chip describes the effective SDK mode and the current window's access.
/// The actual decision for an individual tool still belongs to the SDK.
enum ComposerPermission: Equatable {
    enum Mode: String {
        case request = "always-ask"
        case remember = "always-ask-cached"
        case write
        case automatic = "yolo"

        var title: String {
            switch self {
            case .request, .remember: "需确认"
            case .write: "执行确认"
            case .automatic: "免确认"
            }
        }

        var detail: String {
            switch self {
            case .request: "需要授权的操作会先请你确认。"
            case .remember: "需要授权的操作会先请你确认，已记住的许可可以继续使用。"
            case .write: "读取与写入工作区默认放行，执行类工具仍需确认。单项工具可以有自己的授权规则。"
            case .automatic: "默认自动执行。单项工具仍按各自的授权规则处理。"
            }
        }
    }

    static let setting = "tools.approvalMode"

    case unknown, offline, readOnly, occupied, pending
    case reported(Mode)

    var title: String {
        switch self {
        case .unknown, .offline: "权限"
        case .readOnly, .occupied: "只读"
        case .pending: "待确认"
        case .reported(let mode): mode.title
        }
    }

    var detail: String {
        switch self {
        case .unknown: "未收到工具审批模式。"
        case .offline: "连接恢复后可查看工具权限。"
        case .readOnly: "当前窗口可查看会话。取得编辑权后可以发起操作。"
        case .occupied: "另一个程序正在使用此会话。"
        case .pending: "本轮有一项操作在等你确认。"
        case .reported(let mode): mode.detail
        }
    }

    var icon: NianGaoIcon {
        switch self {
        case .readOnly, .occupied: .lock
        case .reported(.automatic): .prBolt
        default: .prShield
        }
    }
}

@MainActor
final class ComposerPermissionReader {
    private weak var owner: Connection?
    private var focused = false
    private var requested = false
    private var request: Task<Void, Never>?
    private var mode: ComposerPermission.Mode?

    /// The settings projection belongs to the connection's workspace.
    /// Session access and pending approvals are read separately.
    func update(_ session: DesktopSession, refresh: Bool = false, show: @escaping (ComposerPermission) -> Void) {
        let connection = session.connected ? session.connection : nil
        let changed = owner !== connection
        if changed || refresh || (!focused && session.focused) {
            request?.cancel()
            requested = false
        }
        if changed { mode = nil }
        owner = connection
        focused = session.focused
        show(value(in: session))
        guard let connection, connection.supportsPreferences, session.service != nil, !session.loading, !requested else { return }
        requested = true
        request = Task { [weak self, weak session, weak connection] in
            guard let connection else { return }
            let page = try? await connection.settings(query: ComposerPermission.setting)
            guard !Task.isCancelled, let self, let session, session.connected, session.connection === connection else { return }
            if case .option(let raw) = page?.items.first(where: { $0.id == ComposerPermission.setting })?.effective {
                mode = ComposerPermission.Mode(rawValue: raw)
            } else { mode = nil }
            show(value(in: session))
        }
    }

    func value(in session: DesktopSession) -> ComposerPermission {
        guard session.connected else { return .offline }
        if session.selection != nil {
            if session.access == .locked { return .occupied }
            if session.access == .observe { return .readOnly }
        }
        if session.approval != nil { return .pending }
        guard owner === session.connection, let mode else { return .unknown }
        return .reported(mode)
    }
}
