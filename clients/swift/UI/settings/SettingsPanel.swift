import SwiftUI
import OmpClient

extension Image {
    func settingsSymbol() -> some View {
        symbolRenderingMode(.monochrome)
            .font(.system(size: 15, weight: .medium))
            .frame(width: 18)
    }
}

extension SettingsRoute {
    @MainActor
    func available(_ session: DesktopSession) -> Bool {
        guard let link = session.connection, session.connected else { return false }
        switch self {
        case .setup, .login, .accounts: return link.supportsProviders
        case .settings, .access: return link.supportsPreferences
        case .models, .roles, .presets: return link.supportsModelCenter && session.service?.canConfigureModels == true
        case .usage: return link.supportsUsageDetails
        }
    }

    var size: NSSize {
        switch self {
        case .setup: NSSize(width: 680, height: 638)
        case .login: NSSize(width: 682, height: 546)
        case .presets: NSSize(width: 810, height: 380)
        default: NSSize(width: 1120, height: 700)
        }
    }
}

extension Plane {
    /// Both quick choices are anchored to the composer. Keep the whole pair
    /// inside the workspace even with the sidebar and inspector open.
    func anchored(_ size: NSSize, minimum: CGFloat, in workspace: Workspace) -> NSRect {
        let box = workspace.editor.convert(workspace.editor.bounds, to: self)
        let above = box.minY - workspace.titleHeight - 10
        let below = bounds.height - box.maxY - GlassMetrics.footer - 18
        let down = workspace.state.welcome ? below >= minimum || below >= above : above < minimum && below > above
        let width = min(size.width, bounds.width - 24)
        let height = min(size.height, max(minimum - 16, down ? below : above), bounds.height - 24)
        let x = max(12, min(box.minX, bounds.width - 12 - width))
        let y = max(10, min(bounds.height - height - 8, down ? box.maxY + 7 : box.minY - height - 7))
        return NSRect(x: x, y: y, width: width, height: height)
    }
}

/// The active window owns the sheet and its key handler. Page state stays in
/// SwiftUI for its entire lifetime, including appearance previews and resizing.
@MainActor
final class SettingsPanel: GlassOverlay {
    private weak var client: ChatWindow?
    private let selection: NSRange
    private let epoch: Int?
    private var keys: ((NSEvent) -> Bool)?
    private(set) var claiming = false
    let card: Panel
    let route: SettingsRoute
    let action, name: String
    private var page: NSHostingView<AnyView>!

    private func content(_ context: SettingsContext) -> AnyView {
        let route = self.route
        return switch route {
        case .setup, .login, .accounts: AnyView(ProviderContent(flow: ProviderFlow(context: context, route: route)))
        case .models, .roles: AnyView(ModelHubView(context: context, roles: route == .roles))
        case .presets: AnyView(ModelPresetView(context: context, action: action, name: name))
        case .settings, .access: AnyView(RuntimeSettingsView(context: context, access: route == .access))
        case .usage: AnyView(BillingContent(flow: BillingFlow(context: context)))
        }
    }

    init(_ window: ChatWindow, _ route: SettingsRoute, action: String, name: String) {
        self.route = route
        self.action = action
        self.name = name
        client = window
        epoch = window.session.connectedEpoch
        let body = window.body
        selection = body.editor.input.selectedRange()
        card = Panel(body.look, .notice)
        super.init(frame: body.bounds)
        body.settingsPanel = self
        wantsLayer = true
        autoresizingMask = [.width, .height]
        window.window.makeFirstResponder(nil)
        body.install(self)
        install(card)
        var context = SettingsContext(session: window.session, look: body.look, defaults: window.defaults,
            editing: { [weak self] in
                guard let self else { throw ClientError.staleSelection }
                return try await self.editing()
            },
            show: { [weak self] next in
                guard let self, let client, client.body.settingsPanel === self else { return }
                client.present(next)
            },
            close: { [weak self] in self?.close() },
            refresh: { [weak window] in
                if route == .accounts || route == .login || route == .setup {
                    window?.body.error.clearModelNotice()
                }
                window?.refreshSettings()
            })
        context.welcomeModel = body.completions.modelsMenu.initial?.model
        context.peek = { [weak self] active in self?.peek(active) }
        context.settingsKeys = { [weak self] in self?.keys = $0 }
        if window.session.connection?.supportsNamedSecrets == true {
            context.insertSecret = { [weak window] in window?.insertGrantedReference($0, owner: $1) }
        }
        page = NSHostingView(rootView: content(context))
        page.matchContainer()
        card.install(page)
        apply()
        needsLayout = true
        layoutSubtreeIfNeeded()
    }

    required init?(coder: NSCoder) { nil }

    private func editing() async throws -> (Connection, String) {
        guard let client, client.body.settingsPanel === self, !claiming else { throw ClientError.staleSelection }
        let service = client.session
        guard let link = service.connection, epoch == service.connectedEpoch, service.connected,
              service.focused, !service.loading, service.active?.state.inFlight != true,
              service.selection == nil || service.access == .edit else { throw ClientError.readOnly }
        if service.selection == nil {
            claiming = true
            defer { claiming = false }
            // Model and preset edits commit their own selection against the
            // revision the user reviewed. Account changes keep the draft's.
            try await client.claimDraft(keepingModel: route == .accounts || route == .login)
        }
        try Task.checkCancellation()
        guard client.body.settingsPanel === self, service.connection === link, service.connectedEpoch == epoch,
              let id = service.selection, service.access == .edit, service.focused,
              service.active?.state.inFlight != true else { throw ClientError.staleSelection }
        return (link, id)
    }

    func apply() {
        card.apply()
        guard let look = client?.body.look else { return }
        layer?.backgroundColor = NSColor.black.withAlphaComponent(route == .presets ? 0 : look.isDark ? 0.2 : 0.08).cgColor
        page.appearance = NSAppearance(named: look.isDark ? .darkAqua : .aqua)
        needsLayout = true
    }

    func peek(_ active: Bool) {
        // Keep the same hit target until the user releases the preview control.
        alphaValue = active ? 0.08 : 1
        revealWorkspaceBackground(behind: card)
    }

    override func layout() {
        super.layout()
        guard let body = client?.body, let page else { return }
        let size = route.size
        if route == .presets {
            let rect = anchored(size, minimum: 300, in: body)
            card.place(rect.minX, rect.minY, rect.width, rect.height)
        } else {
            let w = min(bounds.width - 24, size.width), h = min(bounds.height - 42, size.height)
            card.place((bounds.width - w) / 2, max(32, (bounds.height - h) / 2), w, h)
        }
        page.frame = card.bounds.insetBy(dx: 1, dy: 1)
        revealWorkspaceBackground(behind: card)
    }

    func handle(_ event: NSEvent) -> Bool {
        if (window?.firstResponder as? NSTextView)?.hasMarkedText() == true { return false }
        if let keys { return keys(event) }
        if event.keyCode == 53 { close(); return true }
        return false
    }

    override func mouseDown(with event: NSEvent) {
        guard route == .presets, !card.frame.contains(convert(event.locationInWindow, from: nil)),
              let escape = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [],
                  timestamp: event.timestamp, windowNumber: event.windowNumber, context: nil, characters: "\u{1b}",
                  charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53) else { return }
        _ = handle(escape)
    }

    func close(focus: Bool = true) {
        guard let client, client.body.settingsPanel === self else { return }
        client.body.settingsPanel = nil
        keys = nil
        removeFromSuperview()
        let field = client.body.editor.input
        if focus, field.isEditable {
            client.window.makeFirstResponder(field)
            if NSMaxRange(selection) <= field.string.utf16.count { field.setSelectedRange(selection) }
        }
    }
}
