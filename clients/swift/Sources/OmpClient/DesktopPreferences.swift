import Foundation

// A missing followsSystem keeps the previous explicit dark or light choice.
// Scene identifiers belong to the desktop gallery. Removed scenes have no saved selection.
public struct DesktopTheme: Codable, Equatable, Sendable {
    public static let preferenceKey = "desktop.appearance"
    public static let currentVersion = 1
    public var version = DesktopTheme.currentVersion
    public var dark = false
    public enum Scene: String, Codable, Sendable { case toussaint, wulin, lujia }
    public var lightScene, darkScene: Scene?
    public var scenery = false
    public var motion = true
    public var reduceTransparency = false
    public var followsSystem: Bool?
    public init() {}

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        version = try values.decodeIfPresent(Int.self, forKey: .version) ?? 0
        dark = try values.decodeIfPresent(Bool.self, forKey: .dark) ?? dark
        scenery = try values.decodeIfPresent(Bool.self, forKey: .scenery) ?? scenery
        lightScene = try? values.decode(Scene.self, forKey: .lightScene)
        darkScene = try? values.decode(Scene.self, forKey: .darkScene)
        motion = try values.decodeIfPresent(Bool.self, forKey: .motion) ?? motion
        reduceTransparency = try values.decodeIfPresent(Bool.self, forKey: .reduceTransparency) ?? reduceTransparency
        followsSystem = try values.decodeIfPresent(Bool.self, forKey: .followsSystem)
    }

    public enum Mode: String, CaseIterable, Sendable { case system, light, dark }
    public var mode: Mode {
        get { followsSystem == true ? .system : dark ? .dark : .light }
        set {
            followsSystem = newValue == .system ? true : nil
            if newValue != .system { dark = newValue == .dark }
        }
    }

    public func resolved(systemDark: Bool) -> Self {
        var result = self
        if mode == .system { result.dark = systemDark }
        return result
    }

}

public struct DesktopControls: Codable, Equatable, Sendable {
    public static let preferenceKey = "desktop.controls"
    public enum Font: String, Codable, CaseIterable, Sendable { case system, geist, ioskeleyMono }
    public enum SendKey: String, Codable, CaseIterable, Sendable { case enter, commandEnter }
    public enum ReturnAction: String, Sendable { case send, newline, pass }
    public static let textRange = 13...19
    public var font: Font = .system
    public var customSize: Int?
    public var size: Int {
        get { customSize ?? 15 }
        set { customSize = newValue }
    }
    public var sendKey: SendKey = .enter
    public var showContext = true
    public var showMemory = true
    public var shortcuts: DesktopShortcuts?
    public init() {}

    public var valid: Bool { Self.textRange.contains(size) && shortcuts?.canApply != false }

    public func returnAction(_ flags: Set<DesktopModifier>, marked: Bool, repeating: Bool) -> ReturnAction {
        guard !marked, !repeating else { return .pass }
        if flags == [.shift] { return .newline }
        if flags.isEmpty { return sendKey == .enter ? .send : .newline }
        if flags == [.command], sendKey == .commandEnter { return .send }
        return .pass
    }
}

public struct DesktopOptions: Equatable, Sendable {
    public var theme = DesktopTheme()
    public var controls = DesktopControls()
    public init() {}

    public enum Field: CaseIterable, Sendable {
        case mode, scenery, motion, transparency, font, size, sendKey, context, memory, shortcuts
    }

    public mutating func reset(_ field: Field) {
        let baseline = Self()
        switch field {
        case .mode: theme.mode = baseline.theme.mode
        case .scenery:
            theme.scenery = baseline.theme.scenery
            theme.lightScene = nil
            theme.darkScene = nil
        case .motion: theme.motion = baseline.theme.motion
        case .transparency: theme.reduceTransparency = baseline.theme.reduceTransparency
        case .font: controls.font = baseline.controls.font
        case .size: controls.customSize = nil
        case .sendKey: controls.sendKey = baseline.controls.sendKey
        case .context: controls.showContext = baseline.controls.showContext
        case .memory: controls.showMemory = baseline.controls.showMemory
        case .shortcuts: controls.shortcuts = nil
        }
    }
}
