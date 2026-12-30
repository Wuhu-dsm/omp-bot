import SwiftUI
import OmpClient

enum SettingsRoute: Equatable {
    case setup, login, accounts, models, roles, presets, settings, access, usage
}

/// The window provides the current connection and obtains editing rights on demand.
/// Merely opening a page must not create or change a conversation.
@MainActor
struct SettingsContext {
    let session: DesktopSession
    let look: DesktopAppearance
    let defaults: DesktopDefaults
    let editing: () async throws -> (Connection, String)
    let show: (SettingsRoute) -> Void
    let close: () -> Void
    let refresh: () -> Void
    var connection: Connection? { session.connection }
    var conversation: String? { session.selection }
    var editable: Bool { session.connected && (session.selection == nil || session.access == .edit) }
    var welcomeModel: String? = nil
    var peek: ((Bool) -> Void)? = nil
    var insertSecret: ((ProtectedEntry, String) -> Void)? = nil
    var settingsKeys: ((@escaping (NSEvent) -> Bool) -> Void)? = nil
}
