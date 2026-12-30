import SwiftUI
import OmpClient

extension NSEvent {
    var desktopModifiers: Set<DesktopModifier> {
        var result = Set<DesktopModifier>()
        if modifierFlags.contains(.command) { result.insert(.command) }
        if modifierFlags.contains(.control) { result.insert(.control) }
        if modifierFlags.contains(.option) { result.insert(.option) }
        if modifierFlags.contains(.shift) { result.insert(.shift) }
        return result
    }
}

extension DesktopAction {
    var settingName: String {
        switch self {
        case .models: "模型中心"
        case .temporary: "仅本轮切换模型"
        case .cycle: "轮换会话模型"
        case .settings: "设置"
        case .usage: "用量与额度"
        case .sidebar: "收放侧栏"
        }
    }
}

extension DesktopChord {
    var shortcutLabel: String {
        let symbols: [(DesktopModifier, String)] = [(.control, "⌃"), (.option, "⌥"), (.command, "⌘"), (.shift, "⇧")]
        return symbols.compactMap { modifiers.contains($0.0) ? $0.1 : nil }.joined() + key.uppercased()
    }
}

extension RuntimeSettings {
    var displayedActions: [DesktopAction] {
        modifiedKeys ? recorder?.preview.modified ?? [] : DesktopAction.allCases
    }

    func beginRecording(_ action: DesktopAction) {
        guard canEditLocal, let recorder else { return }
        recorder.begin(action)
        keyWarning = nil
    }

    func cancelRecording() {
        keyGeneration += 1
        recorder?.cancelRecording()
        keyWarning = nil
    }

    private func recorded(_ recorder: ShortcutRecorder, action: DesktopAction?) {
        if recorder.preview.canApply {
            keyWarning = nil
            let original = draft?.current.controls.shortcuts
            change { draft in
                if recorder.preview.overrides == (original?.overrides ?? [:]) {
                    draft.controls.shortcuts = original
                } else {
                    draft.controls.shortcuts = recorder.preview.modified.isEmpty ? nil : recorder.preview
                }
            }
        } else if let action, let conflict = recorder.preview.conflicts(action).first {
            keyWarning = "已用于「\(conflict.settingName)」，请换一个组合。"
        } else {
            keyWarning = "这是保留快捷键，请换一个组合。"
        }
    }

    func restoreKeys(_ action: DesktopAction? = nil) {
        guard canEditLocal, let recorder else { return }
        cancelRecording()
        let generation = keyGeneration
        Task {
            guard generation == keyGeneration, canEditLocal else { return }
            do {
                guard try await recorder.restore(action), generation == keyGeneration, canEditLocal else { return }
                recorded(recorder, action: action)
            } catch {
                if generation == keyGeneration { keyWarning = Self.explain(error) }
            }
        }
    }

    @discardableResult
    func handle(_ event: NSEvent) -> Bool {
        guard event.type == .keyDown, !disposed else { return false }
        if let editor = (event.window ?? NSApp.keyWindow)?.firstResponder as? NSTextView,
           editor.hasMarkedText() { return false }
        let flags = event.modifierFlags.intersection([.command, .control, .option, .shift])
        let letter = event.charactersIgnoringModifiers?.lowercased() ?? ""
        if event.keyCode == 53 {
            if event.isARepeat { return true }
            if decision != nil { dismissDecision() }
            else if recorder?.recording != nil { cancelRecording() }
            else if !query.isEmpty { query = "" }
            else { leave() }
            return true
        }
        if let recorder, let action = recorder.recording, canEditLocal {
            guard !event.isARepeat else { return true }
            let modifiers = event.desktopModifiers
            keyGeneration += 1
            let generation = keyGeneration
            Task {
                guard generation == keyGeneration, canEditLocal else { return }
                do {
                    let success = try await recorder.record(key: letter, modifiers: modifiers)
                    guard generation == keyGeneration, canEditLocal else { return }
                    if success { recorded(recorder, action: action) }
                    else { keyWarning = "请按住 ⌘ 或 ⌃，再按字母、数字或逗号。" }
                } catch {
                    if generation == keyGeneration { keyWarning = Self.explain(error) }
                }
            }
            return true
        }
        if flags == .command && letter == "f" {
            if decision == nil && !event.isARepeat { focusSearch += 1 }
            return true
        }
        if recorder?.current[.settings].matches(key: letter, modifiers: event.desktopModifiers) == true {
            if !event.isARepeat { leave() }
            return true
        }
        return false
    }
}
