import OmpClient
import SwiftUI

struct ThemeButtons: View {
    let palette: Palette
    let dark, motion: Bool
    let select: (DesktopTheme.Mode) -> Void

    var body: some View {
        HStack(spacing: 4) {
            choice(.light, "浅色", "sun.max", selected: !dark)
            choice(.dark, "深色", "moon", selected: dark)
        }
    }

    private func choice(_ mode: DesktopTheme.Mode, _ label: String, _ icon: String, selected: Bool) -> some View {
        Button { select(mode) } label: {
            Image(systemName: icon)
                .symbolVariant(selected ? .fill : .none)
                .font(.system(size: 15, weight: .medium))
                .frame(width: 42, height: 32)
                .background { if selected { GlassSelection(palette: palette) } }
        }
        .buttonStyle(GlassPress(motion: motion))
        .accessibilityLabel(Text(label))
        .accessibilityAddTraits(selected ? .isSelected : [])
        .help(Text("切换到" + label))
    }
}

struct AppearanceControls: View {
    let look: DesktopAppearance
    let palette: Palette
    let dark, motion: Bool

    init(_ look: DesktopAppearance) {
        self.look = look
        palette = look.palette
        dark = look.isDark
        motion = look.animatesControls
    }

    var buttons: ThemeButtons {
        ThemeButtons(palette: palette, dark: dark, motion: motion, select: look.setTheme)
    }

    var body: some View {
        VStack(spacing: 6) {
            HStack {
                Text("配色")
                Spacer(minLength: 4)
                buttons
            }
            option("播放动效", \.motion, look.toggleMotion)
            option("减少透明度", \.reduceTransparency, look.toggleTransparency)
        }
        .font(.glass(.body))
    }

    private func option(_ title: String, _ key: KeyPath<DesktopAppearance, Bool>, _ change: @escaping () -> Void) -> some View {
        let binding = Binding(get: { look[keyPath: key] }, set: { if $0 != look[keyPath: key] { change() } })
        return Toggle(isOn: binding) {
            Text(title).frame(maxWidth: .infinity, alignment: .leading)
        }
        .toggleStyle(.switch).controlSize(.small).frame(height: 34)
        .modifier(GlassFeedback(motion: motion, radius: GlassMetrics.controlRadius))
    }
}
