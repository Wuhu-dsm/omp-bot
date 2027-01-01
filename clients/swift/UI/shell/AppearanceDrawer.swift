import OmpClient
import SwiftUI

struct ThemeButtons: View {
    let look: DesktopAppearance
    let palette: Palette
    let dark, motion: Bool
    let select: (DesktopTheme.Mode) -> Void
    @Namespace private var highlight

    var body: some View {
        HStack(spacing: 0) {
            choice(.light, "浅色", .sun, selected: !dark)
            choice(.dark, "深色", .moon, selected: dark)
        }
        .padding(4)
        .background(Color(nsColor: palette.track), in: Capsule())
        .animation(motion ? DesktopMotion.selection : nil, value: dark)
    }

    private func choice(_ mode: DesktopTheme.Mode, _ label: String, _ icon: NianGaoIcon, selected: Bool) -> some View {
        Button { select(mode) } label: {
            NianGaoSymbol(icon, look, size: 18)
                .foregroundStyle(Color(nsColor: selected ? palette.ink : palette.secondary))
                .frame(width: 44, height: 28)
                .background {
                    if selected {
                        DesktopSurface(palette: palette, role: .thumb)
                            .matchedGeometryEffect(id: "theme", in: highlight)
                    }
                }
        }
        .buttonStyle(DesktopPress(motion: motion, radius: 14, palette: palette))
        .accessibilityLabel(Text(label))
        .accessibilityAddTraits(selected ? .isSelected : [])
        .help(Text("切换到" + label))
    }
}

struct AppearanceControls: View {
    @ObservedObject var look: DesktopAppearance
    let palette: Palette
    let dark, motion: Bool
    private var preview = State<NianGaoCoat?>(initialValue: nil)

    init(_ look: DesktopAppearance) {
        self.look = look
        palette = look.palette
        dark = look.isDark
        motion = look.animatesControls
    }

    var buttons: ThemeButtons {
        ThemeButtons(look: look, palette: palette, dark: dark, motion: motion, select: look.setTheme)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("年糕的睡衣").font(.desktop(.labelStrong))
                .foregroundStyle(Color(nsColor: palette.section))
                .accessibilityAddTraits(.isHeader)
            HStack(spacing: 8) {
                ForEach(NianGaoCoat.allCases, id: \.self) { coat in
                    outfit(coat)
                }
            }
            .padding(.bottom, 8)
            HStack {
                Text("配色")
                Spacer(minLength: 4)
                buttons
            }
            option("播放动效", \.motion, look.toggleMotion)
            option("减少透明度", \.reduceTransparency, look.toggleTransparency)
        }
        .font(.desktop(.body))
        .padding(.horizontal, 6)
        .padding(.top, 12)
    }

    private func outfit(_ coat: NianGaoCoat) -> some View {
        let selected = coat == look.coat
        let inside = preview.wrappedValue == coat
        return Button {
            if !selected { look.coat = coat }
        } label: {
            VStack(spacing: 5) {
                NianGaoAvatar(look, pose: inside ? .wave : .idle, size: 56,
                              coat: coat, animated: motion && inside)
                Text(coat.title).font(.desktop(selected ? .labelStrong : .label))
            }
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity)
            .background(DesktopSurface(palette: palette, role: selected ? .selection : .panel, radius: 16))
            .overlay(alignment: .topTrailing) {
                if selected {
                    NianGaoSymbol(.check, look, size: 14).padding(6)
                }
            }
        }
        .buttonStyle(DesktopPress(motion: motion, radius: 16, palette: palette))
        .onHover { hovering in
            if hovering { preview.wrappedValue = coat }
            else if preview.wrappedValue == coat { preview.wrappedValue = nil }
        }
        .accessibilityLabel(coat.title + "睡衣")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func option(_ title: String, _ key: KeyPath<DesktopAppearance, Bool>, _ change: @escaping () -> Void) -> some View {
        let binding = Binding(get: { look[keyPath: key] }, set: { if $0 != look[keyPath: key] { change() } })
        return Toggle(isOn: binding) {
            Text(title).frame(maxWidth: .infinity, alignment: .leading)
        }
        .toggleStyle(.switch).controlSize(.small).frame(height: 34)
        .modifier(DesktopFeedback(motion: motion, radius: DesktopMetrics.controlRadius, palette: palette))
    }
}
