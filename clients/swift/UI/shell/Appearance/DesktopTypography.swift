import SwiftUI
import OmpClient

enum DesktopTextRole: CaseIterable {
    case panelTitle, title, body, bodyStrong, input, label, labelStrong, caption, captionStrong, micro, code
    case emphasis
    case readingBody, readingStrong, readingTitle1, readingTitle2, readingTitle3, readingTitle4, readingTitle5, readingTitle6
    case readingMetric, readingCompactMetric

    var size: CGFloat {
        switch self {
        case .panelTitle: 20
        case .title: 16
        case .input: 15
        case .body, .bodyStrong, .code: 14
        case .label, .labelStrong: 13
        case .caption, .captionStrong: 12
        case .micro: 11
        case .readingMetric: 27
        case .readingCompactMetric: 23
        case .emphasis: 20
        case .readingBody, .readingStrong: 15.5
        case .readingTitle6: 16
        case .readingTitle1: 28
        case .readingTitle2: 24
        case .readingTitle3: 21
        case .readingTitle4: 19
        case .readingTitle5: 17
        }
    }

    var weight: NSFont.Weight {
        switch self {
        case .panelTitle, .title, .emphasis: .medium
        case .bodyStrong, .labelStrong, .captionStrong, .readingStrong,
             .readingTitle1, .readingTitle2, .readingTitle3, .readingTitle4, .readingTitle5, .readingTitle6,
             .readingMetric, .readingCompactMetric: .medium
        default: .regular
        }
    }

    var lineHeight: CGFloat {
        switch self {
        case .readingBody, .readingStrong: 23.5
        case .readingTitle6: 22
        case .readingTitle1: 34
        case .readingTitle2: 30
        case .readingTitle3: 27
        case .readingTitle4: 25
        case .readingTitle5: 22
        case .readingMetric: 32
        case .readingCompactMetric: 28
        case .panelTitle, .emphasis: 26
        case .title: 22
        case .body, .bodyStrong: 20
        case .input: 24
        case .label, .labelStrong: 18
        case .caption, .captionStrong: 16
        case .micro: 14
        case .code: 21
        }
    }
}

extension Font {
    static func desktop(_ role: DesktopTextRole, size: CGFloat? = nil) -> Font {
        .system(size: size ?? role.size, weight: role.weight == .medium ? .medium : .regular,
                design: role == .code ? .monospaced : .default)
    }
}

extension DesktopAppearance {
    var composerRole: DesktopTextRole { .input }
    var composerFont: NSFont { chatFont(composerRole) }

    func chatFont(_ role: DesktopTextRole) -> NSFont {
        let controls = options.controls
        return font(role, size: controls.customSize.map { CGFloat($0) }, face: controls.font)
    }

    func font(_ role: DesktopTextRole, size: CGFloat? = nil, face: DesktopControls.Font = .system) -> NSFont {
        let size = size ?? role.size
        if role == .code || face == .ioskeleyMono {
            return NSFont.monospacedSystemFont(ofSize: size, weight: role.weight)
        }
        let system = NSFont.systemFont(ofSize: size, weight: role.weight)
        // Persisted face identifiers survive the switch to macOS type designs.
        if face == .geist, let rounded = system.fontDescriptor.withDesign(.rounded),
           let font = NSFont(descriptor: rounded, size: size) { return font }
        return system
    }
}
