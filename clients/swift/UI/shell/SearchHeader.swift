import SwiftUI

/// The field stays mounted while the query or the active palette changes.
final class SearchHeader: Plane {
    let field = NSTextField()
    private let title = caption()
    private let icon = NSImageView()
    private let spinner = NSProgressIndicator()
    private let rule = Plane()
    private let close: Action
    private let theme: DesktopAppearance
    private let prompt: String?
    private var entered = false

    init(_ theme: DesktopAppearance, name: String, prompt: String?) {
        self.theme = theme
        self.prompt = prompt
        close = Action(theme, "关闭")
        super.init(frame: .zero)
        title.stringValue = name
        title.font = theme.font(.title)
        title.isHidden = prompt != nil
        field.isHidden = prompt == nil
        field.font = theme.font(.body, size: 17)
        field.isBordered = false
        field.isBezeled = false
        field.drawsBackground = false
        field.focusRingType = .none
        field.usesSingleLineMode = true
        field.setAccessibilityLabel(name)
        icon.image = NianGaoIcon.search.image(theme, size: 16)
        icon.isHidden = prompt == nil
        icon.setAccessibilityElement(false)
        close.image = NianGaoIcon.close.image(theme, size: 20)
        close.radius = 16
        rule.wantsLayer = true
        rule.passesClicks = true
        spinner.style = .spinning
        spinner.controlSize = .small
        spinner.isDisplayedWhenStopped = false
        spinner.setAccessibilityLabel("正在查找")
        install(field, title, icon, close, spinner, rule)
        apply()
    }

    required init?(coder: NSCoder) { nil }

    func bind(_ delegate: NSTextFieldDelegate, dismiss: @escaping () -> Void) {
        field.delegate = delegate
        close.perform = dismiss
    }

    func loading(_ value: Bool) {
        if value { spinner.startAnimation(nil) } else { spinner.stopAnimation(nil) }
    }

    func apply() {
        let p = theme.palette
        appearance = NSAppearance(named: theme.isDark ? .darkAqua : .aqua)
        title.textColor = p.ink
        icon.contentTintColor = p.secondary
        field.textColor = p.ink
        (field.currentEditor() as? NSTextView)?.insertionPointColor = p.ink
        if let prompt {
            field.placeholderAttributedString = NSAttributedString(string: prompt,
                attributes: [.font: theme.font(.body, size: 17), .foregroundColor: p.secondary])
        }
        rule.layer?.backgroundColor = p.line.cgColor
        close.needsDisplay = true
    }

    override func layout() {
        super.layout()
        let w = bounds.width, y = bounds.midY
        close.place(w - 48, y - 16, 32, 32)
        spinner.place(w - 70, y - 8, 16, 16)
        rule.place(12, bounds.height - 1, w - 24, 1)
        title.placeLine(x: 24, centerY: y, width: w - 102)
        icon.place(28, y - 8, 16, 16)
        field.placeLine(x: 56, centerY: y, width: w - 132)
    }

    func arrange(_ panel: Panel, in area: NSRect, results: NSView, footer: NSView? = nil,
                 sessionCount: Int? = nil) {
        let width = min(512, max(0, area.width - 24))
        let header: CGFloat = 64, bar: CGFloat = footer == nil ? 0 : 52
        let height: CGFloat, top: CGFloat, padding: CGFloat
        if let count = sessionCount {
            // Keep the field still. Only the lower edge follows the results.
            // Heading 22, rows 48, one point between items. The empty state has its own icon and hint.
            let content: CGFloat = count == 0 ? 116 : 22 + CGFloat(count) * 49
            height = min(header + min(352, content + 24), floor(area.height / 2))
            top = area.minY + area.height / 4
            padding = 12
        } else {
            height = min(header + 352 + bar, max(242, (area.height / 2).rounded()), max(0, area.height - 36))
            top = area.midY - height / 2
            padding = 6
        }
        panel.place(area.midX - width / 2, top, width, height)
        place(0, 0, width, header)
        results.place(12, header + padding, width - 24, height - header - bar - (sessionCount == nil ? 16 : 24))
        footer?.place(12, height - bar, width - 24, bar)

        guard !entered, !panel.bounds.isEmpty else { return }
        entered = true
        if theme.animatesControls {
            let pop = CABasicAnimation(keyPath: "transform")
            let anchor = panel.layer?.anchorPoint ?? .zero
            let x = width * (0.5 - anchor.x), y = height * (0.5 - anchor.y)
            let center = CATransform3DMakeTranslation(x, y, 0)
            pop.fromValue = CATransform3DTranslate(CATransform3DScale(center, 1.05, 1.05, 1), -x, -y, 0)
            pop.toValue = CATransform3DIdentity
            pop.duration = DesktopMotion.panelDuration
            pop.timingFunction = CAMediaTimingFunction(controlPoints: 0.15, 1, 0.4, 1)
            panel.layer?.add(pop, forKey: "finder")
        }
    }
}

struct SearchResult: View {
    let icon, title, detail, query: String
    let lines: Int
    let selected: Bool
    let palette: Palette
    let motion: Bool
    var currentValue: String?
    var template: NSImage?
    let choose: () -> Void

    private var label: Text {
        guard !query.isEmpty else { return Text(title) }
        var text = AttributedString(title)
        if let range = text.range(of: query, options: .caseInsensitive) {
            text[range].backgroundColor = Color(nsColor: palette.focus).opacity(0.30)
            text[range].font = Font.desktop(.labelStrong)
        }
        return Text(text)
    }

    private var glyph: Image {
        if currentValue != nil { return Image(systemName: "checkmark.circle.fill") }
        if let template { return Image(nsImage: template).renderingMode(.template) }
        return Image(systemName: icon)
    }

    var body: some View {
        Button(action: choose) {
            HStack(spacing: 8) {
                glyph
                    .foregroundStyle(Color(nsColor: palette.secondary))
                    .frame(width: 36, height: 36)
                    .background(Color(nsColor: palette.panel), in: Circle())
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    label.lineLimit(lines).multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    if !detail.isEmpty {
                        Text(detail).font(.desktop(.micro)).lineLimit(1).truncationMode(.middle)
                            .foregroundStyle(Color(nsColor: palette.secondary))
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if selected {
                    Image(systemName: "return").foregroundStyle(Color(nsColor: palette.secondary))
                        .accessibilityHidden(true)
                }
            }
            .padding(6)
            .background {
                if selected { DesktopSurface(palette: palette, role: .panel, radius: DesktopMetrics.controlRadius) }
            }
        }
        .buttonStyle(DesktopPress(motion: motion, palette: palette))
        .accessibilityValue(currentValue ?? "")
        .accessibilityAddTraits(selected ? [.isSelected] : [])
    }
}

struct PanelTabs: View {
    let names: [String]
    let selected: Int
    let palette: Palette
    let motion: Bool
    let select: (Int) -> Void

    var body: some View {
        DesktopSegments(options: names.indices.map { (value: $0, title: names[$0]) },
                        selection: Binding(get: { selected }, set: { select($0) }), palette: palette, motion: motion)
    }
}
