import SwiftUI
import Combine
import OmpClient

extension View {
    /// The page and its children observe their existing form. Forward display
    /// changes there without replacing the hosted view or restarting its tasks.
    @MainActor
    func settingsAppearance(_ look: DesktopAppearance, refresh: ObservableObjectPublisher) -> some View {
        let accessibility = NSWorkspace.shared.notificationCenter
            .publisher(for: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification)
            .map { _ in () }
        // DesktopAppearance publishes before committing the new options.
        let updates = look.objectWillChange.merge(with: accessibility).receive(on: DispatchQueue.main)
        return self
            .foregroundStyle(Color(nsColor: look.palette.ink))
            .tint(Color(nsColor: look.palette.accent))
            .environment(\.colorScheme, look.isDark ? .dark : .light)
            .onReceive(updates) { _ in refresh.send() }
    }
}

extension Image {
    func settingsSymbol() -> some View {
        symbolRenderingMode(.monochrome)
            .font(.system(size: 15, weight: .medium))
            .frame(width: 20, height: 20)
    }
}

extension SettingsRoute {
    @MainActor
    func available(_ session: DesktopSession) -> Bool {
        guard let link = session.connection, session.connected else { return false }
        switch self {
        case .setup, .login, .accounts: return link.supportsProviders
        case .settings, .access: return link.supportsPreferences
        case .models, .roles, .presets: return link.supportsModelCenter && session.service?.workspace != nil
        case .usage: return link.supportsUsageDetails
        }
    }

    var commandSurface: Bool { self == .login || self == .models || self == .roles }

    var size: NSSize {
        switch self {
        case .setup: NSSize(width: 680, height: 638)
        case .login: NSSize(width: 790, height: 534)
        case .presets: NSSize(width: 810, height: 380)
        case .settings, .access, .accounts: NSSize(width: 800, height: 600)
        case .usage: NSSize(width: 910, height: 648)
        case .models, .roles: NSSize(width: 1110, height: 704)
        }
    }
}

extension Plane {
    enum DockPanel {
        case picker, context, presets

        var minimum: CGFloat { self == .picker ? 410 : 300 }
        var usable: CGFloat { self == .picker ? 235 : 165 }
    }

    /// Model controls sit on the left and context on the right of the same tray.
    func anchored(_ size: NSSize, for kind: DockPanel, in workspace: Workspace) -> NSRect {
        let box = workspace.editor.convert(workspace.editor.bounds, to: self)
        let edge: CGFloat = bounds.width < 510 ? 10 : 16
        let gap: CGFloat = 8
        let above = box.minY - gap - edge
        let below = bounds.height - box.maxY - edge - 8
        let down = below > above && above < kind.minimum
        let room = down ? below : above
        let width = min(size.width, bounds.width - 2 * edge)
        if room < kind.usable {
            let height = min(size.height, bounds.height - 2 * edge)
            return NSRect(x: (bounds.width - width) / 2, y: (bounds.height - height) / 2, width: width, height: height)
        }
        let height = min(size.height, room)
        let leading = kind == .context ? box.maxX - width : box.minX
        let x = max(edge, min(leading, bounds.width - edge - width))
        let y = down ? box.maxY + 8 : box.minY - height - gap
        return NSRect(x: x, y: y, width: width, height: height)
    }
}

/// The active window owns the sheet and its key handler. Page state stays in
/// SwiftUI for its entire lifetime, including appearance previews and resizing.
@MainActor
final class SettingsPanel: DesktopOverlay {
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
        let kind: Panel.Kind = switch route {
        case .settings, .access: .settings
        case .login, .models, .roles: .command
        case .presets: .menu
        default: .dialog
        }
        card = Panel(body.look, kind)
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
        page = NSHostingView(rootView: content(context))
        page.matchContainer()
        page.wantsLayer = true
        page.layer?.cornerCurve = .continuous
        page.layer?.cornerRadius = card.radius
        page.layer?.masksToBounds = true
        card.install(page)
        apply()
        needsLayout = true
        layoutSubtreeIfNeeded()
        if body.look.animatesControls {
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = 0
            fade.toValue = 1
            fade.duration = kind == .command ? 0.18 : DesktopMotion.enterDuration
            fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
            layer?.add(fade, forKey: "settings.open")
            if kind == .command { card.reveal(fromBelow: true) }
        }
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
        let palette = look.palette
        let scrim = route.commandSurface && !palette.highContrast
            ? (palette.dark ? palette.scrim : palette.ink).withAlphaComponent(palette.dark ? 0.43 : 0.24)
            : palette.scrim
        layer?.backgroundColor = (route == .presets ? NSColor.clear : scrim).cgColor
        if !look.animatesControls {
            layer?.removeAnimation(forKey: "settings.open")
            card.layer?.removeAnimation(forKey: "popover")
        }
        page.appearance = NSAppearance(named: look.isDark ? .darkAqua : .aqua)
        needsLayout = true
    }

    func peek(_ active: Bool) {
        // Keep the same hit target until the user releases the preview control.
        alphaValue = active ? 0.08 : 1
    }

    override func layout() {
        super.layout()
        guard let body = client?.body, let page else { return }
        let size = route.size
        if route == .presets {
            let rect = anchored(size, for: .presets, in: body)
            card.place(rect.minX, rect.minY, rect.width, rect.height)
        } else {
            let inset: CGFloat = route.commandSurface ? 20 : bounds.width < 760 ? 16 : 32
            let w = min(bounds.width - inset * 2, size.width)
            let h = min(bounds.height - (route.commandSurface ? 40 : 64), size.height)
            card.place((bounds.width - w) / 2, (bounds.height - h) / 2, w, h)
        }
        page.frame = card.bounds.insetBy(dx: 1, dy: 1)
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
