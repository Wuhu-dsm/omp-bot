import AppKit
import OmpClient

extension ModelWorkspace {
    private func confirmStrip() {
        switch strip {
        case let .name(save): submitName(save: save)
        case let .confirm(action): confirm(action)
        case .help, .compact: cancelOverlay()
        default: chooseChip(cursor)
        }
    }

    private func routeStrip(_ event: NSEvent, letter: String) -> Bool {
        switch event.keyCode {
        case 53: cancelOverlay()
        case 36, 76: confirmStrip()
        default:
            if case .name = strip { return false }
            if case .groups = strip, letter == "p" { stepPreset(event.modifierFlags.contains(.shift) ? -1 : 1) }
            else if case .groups = strip, letter == "s" { showName(save: true) }
            else if [123, 124, 125, 126, 48].contains(event.keyCode) {
                let back = [123, 126].contains(event.keyCode) || event.keyCode == 48 && event.modifierFlags.contains(.shift)
                stepStrip(back ? -1 : 1)
            } else { return false }
        }
        return true
    }

    func handle(_ event: NSEvent) -> Bool {
        let code = event.keyCode
        let flags = event.modifierFlags
        let letter = event.charactersIgnoringModifiers?.lowercased() ?? ""
        if (event.window?.firstResponder as? NSTextView)?.hasMarkedText() == true { return false }
        if saving { return true }
        if !valid || stale || loading {
            if code == 53 { context.close(); return true }
            return false
        }
        if event.isARepeat && ([36, 76, 53].contains(code) ||
            field == nil && (["p", "c", "x", "s", "n", "f"].contains(letter) || [51, 117].contains(code))) { return true }
        if strip != nil { return routeStrip(event, letter: letter) }
        if assignment != nil {
            switch code {
            case 53: cancelAssignment()
            case 36, 76: confirmAssignment()
            case 125, 126: assignment?.move(code == 125 ? 1 : -1)
            case 123, 124: assignment?.adjust(code == 124 ? 1 : -1)
            default: return false
            }
            return true
        }
        if code == 53 {
            if info { info = false }
            else if !query.isEmpty, presetMode != .save { search("") }
            else if presetMode == .save || presetMode == .delete { returnToPresets() }
            else { leave() }
            return true
        }
        if presetMode != nil {
            if flags.contains(.command) || flags.contains(.control) || flags.contains(.option) { return false }
            if code == 36 || code == 76 {
                if info { info = false; field = .search }
                else { activatePreset() }
                return true
            }
            if presetMode == .save { return false }
            if code == 125 || code == 126 { movePreset(code == 125 ? 1 : -1); return true }
            if code == 48 && narrow { info.toggle(); field = info ? nil : .search; return true }
            return false
        }
        if flags.contains(.command) {
            if letter == "f" { focusSearch(); return true }
            if code == 36 || code == 76 { apply(); return true }
            return false
        }
        if flags.contains(.option) && code == 15 {
            if target == nil { chooseScope(scope == .roles ? .all : .roles) }
            return true
        }
        if code == 48 {
            rail.toggle()
            field = nil
            info = false
            return true
        }
        if code == 123 || code == 124 {
            let delta = code == 123 ? -1 : 1
            if flags.contains(.option) { switchTab(delta) }
            else if flags.contains(.control) && scope == .roles && managesRoles { stepPreset(delta) }
            else if field == .search && !query.isEmpty { return false }
            else { rail = delta < 0; field = nil; info = false }
            return true
        }
        if flags.contains(.control) || flags.contains(.option) { return false }
        if code == 125 || code == 126 {
            let delta = code == 125 ? 1 : -1
            if flags.contains(.shift) && scope == .roles && managesRoles && query.isEmpty { move(row, delta) }
            else { moveCursor(delta) }
            return true
        }
        if code == 36 || code == 76 {
            if rail { rail = false } else { enter() }
            return true
        }
        if code == 115 || code == 119 { moveCursor(code == 115 ? -1 : 1, edge: true); return true }
        if code == 116 || code == 121 {
            moveCursor(code == 116 ? -pageStep : pageStep, paging: true)
            return true
        }
        if field != nil { return false }
        if letter == "?" { present(.help); return true }
        if letter == "/" { focusSearch(); return true }
        if scope != .roles || rail || !managesRoles {
            if let text = event.characters, text.count == 1, !text.trimmingCharacters(in: .whitespaces).isEmpty,
               text.unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) }) {
                focusSearch()
                search(query + text)
                return true
            }
            return false
        }
        if rows.isEmpty { return false }
        if code == 51 || code == 117 { if canClear { clear(row) }; return true }
        switch letter {
        case "x": if canClear { clear(row) }
        case "f": add(row.owner)
        case "t": editEffort()
        case "c": if case let .role(id) = row { toggleCycle(id) }
        case "k": if let model = selectedItem { present(.compact(model)) }
        case "n": showName(save: false)
        case "s": showName(save: true)
        case "p": stepPreset(flags.contains(.shift) ? -1 : 1)
        case "[", "]": move(row, letter == "[" ? -1 : 1)
        default: return false
        }
        return true
    }
}
