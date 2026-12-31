import AppKit

@MainActor
final class CatboyView: ArtView {
    override var intrinsicContentSize: NSSize { NSSize(width: 270, height: 160) }

    override init(_ look: DesktopAppearance) {
        super.init(look)
        setAccessibilityElement(true)
        setAccessibilityLabel("Catboy")
        appearanceChanged()
    }
    required init?(coder: NSCoder) { nil }

    override func appearanceChanged() {
        setAccessibilityRole(look.animatesControls ? .button : .image)
        setAccessibilityHelp(look.animatesControls ? "轻点摸摸猫咪" : nil)
        window?.invalidateCursorRects(for: self)
        super.appearanceChanged()
    }

    override func resetCursorRects() {
        if look.animatesControls { addCursorRect(bounds, cursor: .pointingHand) }
    }

    override func mouseDown(with event: NSEvent) {
        if look.animatesControls { look.clock.pet() }
    }

    override func accessibilityPerformPress() -> Bool {
        guard look.animatesControls else { return false }
        look.clock.pet()
        return true
    }
}
