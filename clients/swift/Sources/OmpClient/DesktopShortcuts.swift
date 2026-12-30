import Foundation

public enum DesktopAction: String, CaseIterable, Codable, Sendable {
    case models, temporary, cycle, settings, usage, sidebar
}

public enum DesktopModifier: String, Codable, Sendable {
    case control = "ctrl", option = "alt", shift, command = "super"
}

// The event fields and normalized ID are supplied together by the SDK. Keep
// the modifier flags for native dispatch without introducing a key parser.
public struct DesktopChord: Codable, Equatable, Sendable {
    public let id, key: String
    public let modifiers: [DesktopModifier]

    public init(from decoder: Decoder) throws {
        try only(decoder, ["id", "key", "modifiers"])
        enum Field: CodingKey { case id, key, modifiers }
        let data = try decoder.container(keyedBy: Field.self)
        id = try data.decode(String.self, forKey: .id)
        key = try data.decode(String.self, forKey: .key)
        modifiers = try data.decode([DesktopModifier].self, forKey: .modifiers)
        guard key.utf8.count == 1, "abcdefghijklmnopqrstuvwxyz0123456789,".contains(key),
              modifiers.contains(.command) || modifiers.contains(.control) || modifiers == [.option],
              Set(modifiers).count == modifiers.count,
              id == (modifiers.map(\.rawValue) + [key]).joined(separator: "+")
        else { throw ClientError.invalidFrame }
    }

    // DecisionCard owns these combinations only while approval is pending.
    public enum ApprovalAction: String, Sendable { case scope, approve }
    public var approvalAction: ApprovalAction? {
        guard modifiers == [.control] else { return nil }
        switch key {
        case "o": return .scope
        case "q": return .approve
        default: return nil
        }
    }

    public var reserved: Bool {
        // InputText accepts all command/control V combinations for paste.
        if key == "v" { return true }
        // Keep AppKit's standard editing, menu, window and text-system
        // commands and the desktop's existing search and history bindings.
        switch Set(modifiers) {
        case [.command]: return "acdfhkmnoprqstvwxyz".contains(key)
        case [.shift, .command]: return "ghnqvwz".contains(key)
        case [.option, .command]: return "hwm".contains(key)
        case [.control]: return "abdefhjknrtwyz".contains(key)
        case [.control, .command]: return "fq".contains(key)
        case [.control, .shift]: return key == "z"
        case [.control, .command, .shift]: return key == "z"
        default: return false
        }
    }

    public func matches(key: String, modifiers: Set<DesktopModifier>) -> Bool {
        key == self.key && modifiers == Set(self.modifiers)
    }
}

public struct DesktopShortcuts: Codable, Equatable, Sendable {
    private let bindings, defaults: [String: DesktopChord]
    public let quick, backward: DesktopChord

    public init(from decoder: Decoder) throws {
        try only(decoder, ["bindings", "defaults", "quick", "backward"])
        enum Field: CodingKey { case bindings, defaults, quick, backward }
        let fields = try decoder.container(keyedBy: Field.self)
        bindings = try fields.decode([String: DesktopChord].self, forKey: .bindings)
        defaults = try fields.decode([String: DesktopChord].self, forKey: .defaults)
        quick = try fields.decode(DesktopChord.self, forKey: .quick)
        backward = try fields.decode(DesktopChord.self, forKey: .backward)
        let known = Set(DesktopAction.allCases.map(\.rawValue))
        let fixed = Set([quick.id, backward.id])
        guard Set(bindings.keys) == known, Set(defaults.keys) == known,
              fixed.count == 2, quick.modifiers == [.option], backward.modifiers.contains(.control),
              !quick.reserved, !backward.reserved,
              bindings.values.allSatisfy({ $0.modifiers != [.option] }),
              defaults.values.allSatisfy({ !$0.reserved && !fixed.contains($0.id) && $0.modifiers != [.option] }),
              Set(defaults.values.map(\.id)).count == known.count else { throw ClientError.invalidFrame }
    }

    public subscript(_ action: DesktopAction) -> DesktopChord { bindings[action.rawValue]! }
    public var modified: [DesktopAction] {
        DesktopAction.allCases.filter { self[$0] != defaults[$0.rawValue] }
    }
    public var overrides: [DesktopAction: String] {
        Dictionary(uniqueKeysWithValues: modified.map { ($0, self[$0].id) })
    }

    public func conflicts(_ action: DesktopAction) -> [DesktopAction] {
        let key = self[action]
        return DesktopAction.allCases.filter {
            $0 != action && self[$0].matches(key: key.key, modifiers: Set(key.modifiers))
        }
    }

    public func isReserved(_ action: DesktopAction) -> Bool {
        let chord = self[action]
        return chord.reserved || chord == backward || chord == quick
    }

    public var canApply: Bool {
        DesktopAction.allCases.allSatisfy { !isReserved($0) && conflicts($0).isEmpty }
    }

    public func action(key: String, modifiers: Set<DesktopModifier>, marked: Bool, repeating: Bool,
                       modal: Bool = false, approval: Bool = false) -> DesktopAction? {
        guard !marked, !repeating, !modal, canApply else { return nil }
        return DesktopAction.allCases.first {
            let chord = self[$0]
            return (!approval || chord.approvalAction == nil) && chord.matches(key: key, modifiers: modifiers)
        }
    }
}

extension Connection {
    public func desktopShortcuts(_ overrides: [DesktopAction: String] = [:]) async throws -> DesktopShortcuts {
        guard supportsPreferences else { throw ClientError.incompatible }
        struct Recorded: Encodable { let bindings: [String: String] }
        let keys = Dictionary(uniqueKeysWithValues: overrides.map { ($0.key.rawValue, $0.value) })
        return try await call("settings.shortcuts", Recorded(bindings: keys))
    }
}

// Late replies from recording a chord must not undo a subsequent cancellation,
// restoration or different recording.
@MainActor
public final class ShortcutRecorder {
    public private(set) var current, preview: DesktopShortcuts
    public private(set) var recording: DesktopAction?
    public private(set) var validating = false
    private var generation = 0
    private var checkpoint: DesktopShortcuts?
    private let client: Connection

    public init(_ client: Connection, current: DesktopShortcuts) {
        self.client = client
        self.current = current
        preview = current
    }

    public func begin(_ action: DesktopAction) {
        cancelRecording()
        checkpoint = preview
        recording = action
    }

    @discardableResult
    public func record(key: String, modifiers: Set<DesktopModifier>, marked: Bool = false,
                       repeating: Bool = false) async throws -> Bool {
        guard let recording, !marked, !repeating, key.utf8.count == 1,
              "abcdefghijklmnopqrstuvwxyz0123456789,".contains(key),
              modifiers.contains(.command) || modifiers.contains(.control) else { return false }
        var draft = preview.overrides
        draft[recording] = (modifiers.map(\.rawValue).sorted() + [key]).joined(separator: "+")
        return try await replace(draft)
    }

    @discardableResult
    public func restore(_ action: DesktopAction? = nil) async throws -> Bool {
        cancelRecording()
        var draft = preview.overrides
        if let action { draft.removeValue(forKey: action) } else { draft.removeAll() }
        return try await replace(draft)
    }

    private func replace(_ draft: [DesktopAction: String]) async throws -> Bool {
        generation += 1
        let active = generation
        validating = true
        defer { if generation == active { validating = false } }
        let updated = try await client.desktopShortcuts(draft)
        guard generation == active else { return false }
        preview = updated
        if updated.canApply {
            recording = nil
            checkpoint = nil
        }
        return true
    }

    /// Stop one recording without discarding previously accepted changes.
    public func cancelRecording() {
        generation += 1
        recording = nil
        validating = false
        if let checkpoint { preview = checkpoint }
        checkpoint = nil
    }

    public func cancel() {
        cancelRecording()
        preview = current
    }

    public func apply(_ save: (DesktopShortcuts) throws -> Void) throws {
        guard !validating else { throw ClientError.busy }
        guard recording == nil, preview.canApply else { throw ClientError.invalidFrame }
        try save(preview)
        current = preview
        cancel()
    }
}
