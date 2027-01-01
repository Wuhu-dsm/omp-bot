import AppKit
import SwiftUI

// The raw value names a bundled vector, independent of SF Symbols availability.
enum NianGaoIcon: String, CaseIterable {
    case arrow = "composer-arrow"
    case stop = "composer-stop"
    case plus = "composer-plus"
    case microphone = "i-mic"
    case model = "i-model"
    case activity = "i-activity"
    case book = "i-book"
    case branch = "i-branch"
    case bubble = "i-bubble"
    case bulb = "i-bulb"
    case chat = "i-chat"
    case check = "i-check"
    case chip = "i-chip"
    case clock = "i-clock"
    case close = "i-close"
    case code = "i-code"
    case columns = "i-columns"
    case compose = "i-compose"
    case copy = "i-copy"
    case desktop = "i-desktop"
    case down = "i-down"
    case equal = "i-equal"
    case fieldSearch = "i-field-search"
    case file = "i-file"
    case folder = "i-folder"
    case gauge = "i-gauge"
    case gear = "i-gear"
    case infoRound = "i-info-round"
    case latest = "i-latest"
    case lock = "i-lock"
    case moon = "i-moon"
    case more = "i-more"
    case msgFace = "i-msg-face"
    case msgMore = "i-msg-more"
    case msgReply = "i-msg-reply"
    case msgSelect = "i-msg-select"
    case paw = "i-paw"
    case pencil = "i-pencil"
    case pin = "i-pin"
    case play = "i-play"
    case prAlert = "i-pr-alert"
    case prBolt = "i-pr-bolt"
    case prChat = "i-pr-chat"
    case prDone = "i-pr-done"
    case prList = "i-pr-list"
    case prPen = "i-pr-pen"
    case prRun = "i-pr-run"
    case prShield = "i-pr-shield"
    case prSkip = "i-pr-skip"
    case prefKeyboard = "i-pref-keyboard"
    case replay = "i-replay"
    case reply = "i-reply"
    case right = "i-right"
    case search = "i-search"
    case session = "i-session"
    case sheet = "i-sheet"
    case shield = "i-shield"
    case sun = "i-sun"
    case system = "i-system"
    case textEdit = "i-text-edit"
    case tick = "i-tick"
    case wave = "i-wave"

    @MainActor func image(_ look: DesktopAppearance, size: CGFloat) -> NSImage {
        look.niangao.image(self, size: size)
    }
}

@MainActor
final class NianGaoAssets {
    let directory: URL
    let rail: NianGaoRailMotion
    private var templates: [NianGaoIcon: NSImage] = [:]

    init(directory root: URL) throws {
        let directory = root.appendingPathComponent("niangao", isDirectory: true)
        self.directory = directory
        let motion = try Data(contentsOf: directory.appendingPathComponent("rail-motion.json"))
        rail = try JSONDecoder().decode(NianGaoRailMotion.self, from: motion)
        for icon in NianGaoIcon.allCases {
            let name = icon.rawValue + ".svg"
            guard let image = NSImage(contentsOf: directory.appendingPathComponent(name)), image.isValid
            else { throw DesktopAssetError(name) }
            image.isTemplate = true
            templates[icon] = image
        }
        for coat in NianGaoCoat.allCases {
            for pose in NianGaoPose.allCases {
                let name = pose.filename(coat)
                guard FileManager.default.isReadableFile(atPath: directory.appendingPathComponent(name).path)
                else { throw DesktopAssetError(name) }
            }
        }
    }

    fileprivate func image(_ icon: NianGaoIcon, size: CGFloat) -> NSImage {
        // Never resize the shared image. Buttons in different windows may
        // legitimately use different point sizes at the same time.
        let image = NSImage(size: NSSize(width: size, height: size))
        image.addRepresentations(templates[icon]!.representations)
        image.isTemplate = true
        return image
    }
}

struct NianGaoSymbol: View {
    private let image: NSImage
    private let size: CGFloat

    init(_ icon: NianGaoIcon, _ look: DesktopAppearance, size: CGFloat) {
        self.image = icon.image(look, size: size)
        self.size = size
    }

    var body: some View {
        Image(nsImage: image)
            .renderingMode(.template)
            .resizable()
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}
