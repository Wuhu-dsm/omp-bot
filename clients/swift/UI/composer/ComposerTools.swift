import SwiftUI

extension Composer {
    // The editor remains in the responder chain while the row owns keyboard
    // focus. TextKit keeps the insertion range until a panel takes over.
    func handleTools(_ event: NSEvent) -> Bool {
        guard mainDraft, !covered, !holdingSessionTools, !input.hasMarkedText(), !location.isExpanded,
              let window, let body = window.contentView as? Workspace,
              !body.backdrop.coveredByPanel, body.completions.isHidden else { return false }
        let flags = event.modifierFlags.intersection([.control, .command, .shift, .option])
        let controls = bar.rootView
        var items: [ComposerBar.Tool] = [.model]
        if controls.canInspect { items.append(.permission) }
        if controls.usage != nil && controls.canInspect { items.append(.context) }
        if window.firstResponder === input, input.isEditable, event.keyCode == 48, flags.isEmpty {
            if event.isARepeat { return true }
            toolFocus = .model
            if !window.makeFirstResponder(self) { toolFocus = nil }
            return true
        }
        guard window.firstResponder === self, let toolFocus else { return false }
        switch event.keyCode {
        case 53:
            window.makeFirstResponder(input)
        case 48, 123, 124:
            let backward = event.keyCode == 123 || (event.keyCode == 48 && flags.contains(.shift))
            let next = (items.firstIndex(of: toolFocus) ?? 0) + (backward ? -1 : 1)
            if event.keyCode == 48 && !items.indices.contains(next) {
                window.makeFirstResponder(input)
            } else {
                self.toolFocus = items[(next + items.count) % items.count]
            }
        case 36, 76, 49:
            guard !event.isARepeat else { return true }
            switch toolFocus {
            case .model: if controls.canChoose { controls.choose?() }
            case .permission: if controls.canInspect { controls.onPermissions() }
            case .context: if controls.canInspect { controls.usage?.onContext?() }
            }
        default: return false
        }
        return true
    }
}

extension ComposerBar {
    enum Tool { case model, permission, context }

    // Reserve 32 pt per icon before admitting labels. Long provider/model
    // names may truncate but never push the stop or microphone off the tray.
    struct Layout {
        let modelWidth: CGFloat
        let contextTitle, permissionTitle: Bool

        init(width: CGFloat, context: Bool, permission: String) {
            // The send slot remains reserved with an empty draft. Preserve
            // the permission label before spending room on the model name.
            let slots: CGFloat = context ? 6 : 5
            let extra = width - 26 - slots * 32 - (slots - 1) * 4
            let permissionExtra = CGFloat(permission.count) * 13 + 7
            permissionTitle = extra >= permissionExtra
            let remaining = extra - (permissionTitle ? permissionExtra : 0)
            contextTitle = context && remaining >= 52
            let model = remaining - (contextTitle ? 52 : 0)
            modelWidth = model >= 53 ? min(272, 32 + model) : 32
        }
    }

    var press: DesktopPress { DesktopPress(motion: motion, radius: 16, palette: palette) }

    func modelButton(_ layout: Layout) -> some View {
        let full = layout.modelWidth > 32
        return Button { if canChoose { choose?() } } label: {
            HStack(spacing: 6) {
                if let id = badge.provider {
                    ProviderMark(id: id, size: 18, look: look)
                } else {
                    NianGaoSymbol(.model, look, size: 16)
                }
                if full {
                    Text(model).lineLimit(1).truncationMode(.middle)
                    if choose != nil {
                        NianGaoSymbol(.down, look, size: 12)
                            .scaleEffect(y: active == .model ? -1 : 1)
                            .animation(motion ? .easeOut(duration: 0.22) : nil, value: active)
                    }
                }
            }
            .padding(.horizontal, full ? 9 : 0)
            .frame(minWidth: 32, maxWidth: layout.modelWidth, minHeight: 32)
            .fixedSize()
        }
        .buttonStyle(press)
        .focusable(false)
        .disabled(!canChoose || choose == nil)
        .opacity(canChoose && choose != nil || palette.highContrast ? 1 : 0.62)
        .accessibilityLabel((choose == nil ? "当前模型，" : "切换模型，当前为 ") + model)
        .accessibilityIdentifier("composer.model")
        .help(model)
        .modifier(highlight(.model))
    }

    func permissionButton(_ layout: Layout) -> some View {
        Button(action: onPermissions) {
            HStack(spacing: 5) {
                if permission.icon == .prBolt {
                    Image(systemName: "bolt").font(.system(size: 16)).frame(width: 16, height: 16)
                        .accessibilityHidden(true)
                } else {
                    NianGaoSymbol(permission.icon, look, size: 16)
                }
                if layout.permissionTitle { Text(permission.title).fixedSize() }
            }
            .padding(.horizontal, layout.permissionTitle ? 9 : 0)
            .frame(minWidth: 32, minHeight: 32)
        }
        .buttonStyle(press)
        .focusable(false)
        .disabled(!canInspect)
        .accessibilityIdentifier("composer.permission")
        .accessibilityLabel("工具权限")
        .accessibilityValue(permission.title)
        .help(permission.detail)
        .modifier(highlight(.permission))
    }

    func contextButton(_ usage: UsageState, _ layout: Layout) -> some View {
        UsageRing(meter: usage, palette: palette, motion: motion, showTitle: layout.contextTitle, held: heldContext)
            .disabled(!canInspect)
            .opacity(canInspect || palette.highContrast ? 1 : 0.62)
            .accessibilityIdentifier("composer.context")
            .modifier(highlight(.context))
    }

    private func highlight(_ item: Tool) -> some ViewModifier {
        ToolAppearance(focused: focus == item, selected: active == item, palette: palette)
    }
}

private struct ToolAppearance: ViewModifier {
    let focused, selected: Bool
    let palette: Palette

    func body(content: Content) -> some View {
        content
            .background(Capsule().fill(Color(nsColor: palette.picked)).opacity(selected ? 1 : 0))
            .overlay {
                if focused {
                    Capsule().strokeBorder(Color(nsColor: palette.secondary), lineWidth: DesktopStroke.focus)
                        .allowsHitTesting(false)
                }
            }
            .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
