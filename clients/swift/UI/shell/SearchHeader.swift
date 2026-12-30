import SwiftUI

/// Both the history picker and in-session search keep the field mounted as results change.
final class SearchHeader: Plane {
    let field = NSTextField()
    private let title = caption()
    private let icon = NSImageView()
    private let spinner = NSProgressIndicator()
    private let rule = Plane()
    private let close: Action
    private let theme: DesktopAppearance
    private let prompt: String?

    init(_ theme: DesktopAppearance, name: String, prompt: String?) {
        self.theme = theme
        self.prompt = prompt
        self.close = Action(theme, "关闭", icon: "xmark")
        super.init(frame: .zero)
        title.stringValue = name
        title.font = theme.font(.title)
        title.isHidden = prompt != nil
        field.isHidden = prompt == nil
        field.font = theme.font(.body)
        field.isBordered = false
        field.isBezeled = false
        field.drawsBackground = false
        field.focusRingType = .none
        field.usesSingleLineMode = true
        field.setAccessibilityLabel(name)
        icon.image = NSImage(systemSymbolName: "magnifyingglass", accessibilityDescription: nil)
        icon.isHidden = prompt == nil
        rule.wantsLayer = true
        spinner.style = .spinning
        spinner.controlSize = .small
        spinner.isDisplayedWhenStopped = false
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
            field.placeholderAttributedString = NSAttributedString(string: prompt, attributes: [.font: theme.font(.body), .foregroundColor: p.muted])
        }
        rule.layer?.backgroundColor = p.line.cgColor
        close.needsDisplay = true
    }

    override func layout() {
        super.layout()
        let w = bounds.width
        close.place(w - 42, 10, 30, 30)
        spinner.place(w - 66, 17, 16, 16)
        rule.place(1, 50, w - 2, 1)
        title.placeLine(x: 20, centerY: close.frame.midY, width: w - 94)
        icon.place(18, 16, 18, 18)
        field.placeLine(x: 44, centerY: icon.frame.midY, width: w - 116)
    }

    func arrange(_ panel: Panel, in area: NSRect, results: NSView, footer: NSView? = nil) {
        let width = min(768, max(0, area.width - 32)), height = min(504, max(0, area.height - 88))
        panel.place(area.midX - width / 2, area.midY - height / 2, width, height)
        place(0, 0, width, 51)
        let bottom = footer == nil ? height - 10 : height - 45
        results.place(10, 55, width - 20, bottom - 55)
        footer?.place(1, bottom, width - 2, 44)
    }
}

struct SearchResult: View {
    let icon, title, detail, query: String
    let lines: Int
    let selected: Bool
    let palette: Palette
    let motion: Bool
    var currentValue: String?
    let choose: () -> Void

    private var label: Text {
        guard !query.isEmpty, let match = title.range(of: query, options: .caseInsensitive) else { return Text(title) }
        return Text("\(Text(title[..<match.lowerBound]))\(Text(title[match]).font(.glass(.labelStrong)))\(Text(title[match.upperBound...]))")
    }

    var body: some View {
        Button(action: choose) {
            HStack(spacing: 10) {
                Image(systemName: currentValue == nil ? icon : "checkmark.circle.fill")
                    .accessibilityHidden(currentValue != nil)
                    .frame(width: 18).foregroundStyle(Color(nsColor: palette.secondary))
                label.lineLimit(lines).multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true)
                if !detail.isEmpty {
                    Text(detail).font(.glass(.caption)).lineLimit(1).truncationMode(.middle)
                        .foregroundStyle(Color(nsColor: palette.secondary)).frame(maxWidth: 120, alignment: .trailing)
                } else if selected {
                    Image(systemName: "return").foregroundStyle(Color(nsColor: palette.secondary))
                }
            }
            .padding(.horizontal, 10).padding(.vertical, 7).frame(minHeight: 35)
            .background {
                if selected {
                    GlassSelection(palette: palette)
                }
            }
        }
        .buttonStyle(GlassPress(motion: motion))
        .accessibilityValue(currentValue ?? "")
        .accessibilityAddTraits(selected ? [.isSelected] : [])
    }
}

/// The search filters and the usage view switcher share the same travelling highlight.
struct PanelTabs: View {
    let names: [String]
    let selected: Int
    let palette: Palette
    let motion: Bool
    let select: (Int) -> Void
    @Namespace private var selection

    var body: some View {
        HStack(spacing: 1) {
            ForEach(names.indices, id: \.self) { index in
                Button { select(index) } label: {
                    Text(names[index]).font(.glass(index == selected ? .labelStrong : .label))
                        .foregroundStyle(Color(nsColor: index == selected ? palette.ink : palette.secondary))
                        .fixedSize().padding(.horizontal, 12).frame(height: 30)
                        .background {
                            if index == selected {
                                GlassSelection(palette: palette).matchedGeometryEffect(id: "selection", in: selection)
                            }
                        }
                }
                .buttonStyle(GlassPress(motion: motion))
                .accessibilityAddTraits(index == selected ? [.isSelected] : [])
            }
        }
        .animation(motion ? GlassMotion.selection : nil, value: selected)
    }
}
