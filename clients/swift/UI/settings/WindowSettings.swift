import AppKit
import OmpClient

extension ChatWindow {
    func bindSettings() {
        body.showSettings = { [weak self] route in
            guard let self, !body.backdrop.coveredByPanel else { return false }
            return present(route)
        }
        body.editor.onPreset = { [weak body] in _ = body?.showSettings?(.presets) }
        body.sidebar.onAccount = { [weak body] in _ = body?.showSettings?(.accounts) }
    }

    func settingsAvailability() {
        let settings = SettingsRoute.settings.available(session)
        let accounts = SettingsRoute.accounts.available(session)
        body.sidebar.settingsAvailable = settings
        body.sidebar.accountsAvailable = accounts
        body.card.setupAvailable = SettingsRoute.setup.available(session)
    }

    @discardableResult
    func present(_ route: SettingsRoute, action: String = "switch", name: String = "") -> Bool {
        let state = body.state
        guard route.available(session), window.attachedSheet == nil, body.sessionSheet == nil,
              state.approval == nil, state.review == nil, !body.card.confirmingTakeover,
              !body.editor.input.hasMarkedText(), !state.loading else { return false }
        body.settingsPanel?.close(focus: false)
        body.quickPicker?.close(focusInput: false)
        body.closeShortcuts(focus: false)
        body.status.closeUsage(restoreFocus: false)
        body.dismissOverlay()
        body.completions.dismiss()
        _ = SettingsPanel(self, route, action: action, name: name)
        return true
    }

    func refreshSettings() {
        body.look.refreshPreferences()
        act { client in
            try await client.session.refreshService()
            client.body.completions.modelsMenu.sync(force: true)
        }
    }

    func insertGrantedReference(_ entry: ProtectedEntry, owner: String) {
        let field = body.editor
        guard session.selection == owner, session.access == .edit, session.focused,
              let link = session.connection, body.settingsPanel == nil else { return }
        let location = field.pasteLocation()
        act { client in
            let token = try await link.referenceToken(entry)
            guard client.session.connection === link, client.session.selection == owner,
                  client.session.access == .edit, client.session.focused,
                  client.body.settingsPanel == nil, field.window === client.window,
                  client.window.firstResponder === field.input, field.input.isEditable,
                  location == field.pasteLocation(), !field.input.hasMarkedText() else { return }
            field.insertReference(token.value, kind: token.kind, title: token.title,
                                  replacing: location.range, grant: entry.grant)
        }
    }
}

extension Workspace {
    var shortcutBindings: DesktopShortcuts? {
        guard state.connected, let shortcutsDefault else { return nil }
        return look.savedOptions.controls.shortcuts ?? shortcutsDefault
    }

    func quickGesture(_ event: NSEvent) -> Bool {
        shortcutBindings?.quick.matches(key: event.charactersIgnoringModifiers?.lowercased() ?? "",
                                        modifiers: event.desktopModifiers) == true
    }

    func handleConfiguredKey(_ event: NSEvent) -> Bool {
        guard let bindings = shortcutBindings, !editor.input.hasMarkedText(),
              (window?.firstResponder as? NSTextView)?.hasMarkedText() != true else { return false }
        let key = event.charactersIgnoringModifiers?.lowercased() ?? ""
        let modifiers = event.desktopModifiers
        guard modifiers.contains(.control) || modifiers.contains(.command) || modifiers == [.option] else { return false }
        if bindings.quick.matches(key: key, modifiers: modifiers) {
            if !event.isARepeat { completions.pickModel() }
            return true
        }
        if bindings.backward.matches(key: key, modifiers: modifiers) {
            if !event.isARepeat { completions.modelsMenu.cycle(.backward) }
            return true
        }
        guard let action = bindings.action(key: key, modifiers: modifiers, marked: false, repeating: false) else { return false }
        guard !event.isARepeat else { return true }
        switch action {
        case .models: _ = showSettings?(.models)
        case .settings: _ = showSettings?(.settings)
        case .usage:
            if showSettings?(.usage) != true { status.showUsage() }
        case .sidebar: toggleSidebar()
        case .temporary: completions.pickModel(.turn)
        case .cycle: completions.modelsMenu.cycle(.forward)
        }
        return true
    }
}
