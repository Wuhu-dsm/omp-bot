import SwiftUI

struct AppearanceDrawer: View {
    let look: DesktopAppearance
    let palette: Palette
    let scene: Landscape?
    let dark, motion: Bool
    let preview, clue: () -> Void
    @Environment(\.colorSchemeContrast) private var contrast
    private var secondary: Color { Color(nsColor: contrast == .increased ? palette.ink : palette.secondary) }

    init(_ look: DesktopAppearance, preview: @escaping () -> Void, clue: @escaping () -> Void) {
        self.look = look
        palette = look.palette
        scene = look.currentScene
        dark = look.isDark
        motion = look.animatesControls
        self.preview = preview
        self.clue = clue
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Postcard(look: look, scene: scene, action: preview)
                .aspectRatio(1.98, contentMode: .fit)
            Menu {
                ForEach(look.scenes, id: \.id) { item in
                    Button { look.select(item.id) } label: {
                        if item.id == scene?.id { Label(item.label, systemImage: "checkmark") }
                        else { Text(item.label) }
                    }
                }
                Button("无背景") { look.select(nil) }
            } label: {
                Text(scene?.label ?? "无背景").lineLimit(1).fixedSize(horizontal: true, vertical: false)
            }
            .menuStyle(.borderlessButton)
            .font(Font(look.font(.panelTitle)))
            .accessibilityLabel("选择风景")
            .accessibilityValue(scene?.label ?? "无背景")
            .padding(.top, 12)
            Text([scene?.game, dark ? "深色" : "浅色"].compactMap { $0 }.joined(separator: " · "))
                .font(Font(look.font(.caption))).foregroundStyle(secondary)
                .padding(.top, 3)
            swatches.padding(.top, 12)
            HStack {
                Text("明暗主题")
                Spacer(minLength: 4)
                Picker("明暗主题", selection: binding(\.isDark, look.toggleTheme)) {
                    Text("浅色").tag(false)
                    Text("深色").tag(true)
                }
                .labelsHidden().pickerStyle(.segmented)
                .modifier(GlassFeedback(motion: motion, radius: 8))
            }
            .padding(.top, 15)

            if let scene {
                Text("场景互动").font(.glass(.labelStrong)).accessibilityAddTraits(.isHeader).padding(.top, 19)
                Button(action: clue) {
                    Label(scene.spell, systemImage: "sparkles")
                        .font(Font(look.font(.captionStrong)))
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .background(GlassInset(palette: palette))
                }
                .buttonStyle(GlassPress(motion: motion))
                .foregroundStyle(Color(nsColor: contrast == .increased ? palette.ink : palette.accent))
                .accessibilityLabel(Text("播放" + scene.spell))
                .help(Text("点击" + scene.landmark.target + "，" + scene.spell))
                .padding(.top, 10)
            }

            rule.padding(.top, 17).padding(.bottom, 9)
            option("显示风景", \.hasScenery) {
                look.hasScenery ? look.select(nil) : look.restoreScene()
            }
            option("播放动效", \.motion, look.toggleMotion)
            option("减少透明度", \.reduceTransparency, look.toggleTransparency)
        }
        .font(.glass(.body))
        .animation(motion ? GlassMotion.selection : nil, value: scene?.id)
    }

    private func option(_ title: String, _ key: KeyPath<DesktopAppearance, Bool>, _ change: @escaping () -> Void) -> some View {
        Toggle(isOn: binding(key, change)) {
            Text(title).frame(maxWidth: .infinity, alignment: .leading)
        }
        .toggleStyle(.switch).controlSize(.small).frame(height: 34)
        .modifier(GlassFeedback(motion: motion, radius: GlassMetrics.controlRadius))
    }

    private func binding(_ key: KeyPath<DesktopAppearance, Bool>, _ change: @escaping () -> Void) -> Binding<Bool> {
        Binding(get: { look[keyPath: key] }, set: { if $0 != look[keyPath: key] { change() } })
    }

    private var rule: some View {
        Rectangle().fill(Color(nsColor: contrast == .increased ? palette.secondary : palette.line))
            .opacity(contrast == .increased ? 1 : 0.4).frame(height: GlassStroke.separator)
    }

    private var swatches: some View {
        let values = [palette.stock, palette.chrome, palette.ink, palette.accent, palette.alternate, palette.primary]
        return HStack(spacing: 6) {
            ForEach(values.indices, id: \.self) { index in
                Swatch(color: values[index], palette: palette, motion: motion)
            }
        }
    }
}

private struct Postcard: NSViewRepresentable {
    let look: DesktopAppearance
    let scene: Landscape?
    let action: () -> Void

    func makeNSView(context: Context) -> ScenicButton {
        ScenicButton(look, "查看完整风景", icon: "mountain.2", text: "显示风景", style: .subtle)
    }

    func updateNSView(_ button: ScenicButton, context: Context) {
        button.scene = scene
        button.identify(scene == nil ? "显示风景" : "查看完整风景")
        button.setAccessibilityValue(scene?.label ?? "无背景")
        button.perform = action
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView: ScenicButton, context: Context) -> CGSize? {
        proposal.replacingUnspecifiedDimensions()
    }
}

private struct Swatch: View {
    let color: NSColor
    let palette: Palette
    @Environment(\.colorSchemeContrast) private var contrast
    let motion: Bool
    private var copied = State(initialValue: "")
    private var hover = State(initialValue: false)

    var body: some View {
        let rgb = color.usingColorSpace(.sRGB) ?? color
        let hex = "#" + [rgb.redComponent, rgb.greenComponent, rgb.blueComponent].map {
            String(format: "%02X", Int(($0 * 255).rounded()))
        }.joined()
        let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)
        Button {
            NSPasteboard.general.clearContents()
            copied.wrappedValue = NSPasteboard.general.setString(hex, forType: .string) ? hex : ""
        } label: {
            shape.fill(Color(nsColor: color))
                .overlay { if contrast == .increased { shape.strokeBorder(Color(nsColor: palette.ink), lineWidth: GlassStroke.contrast) } }
                .shadow(color: Color(nsColor: palette.shadow).opacity(0.13), radius: 2, y: 1)
                .frame(height: 29)
        }
        .buttonStyle(GlassPress(motion: motion, radius: 8))
        .accessibilityLabel(Text("复制 " + hex)).help(Text((copied.wrappedValue == hex ? "已复制 " : "复制 ") + hex))
        .offset(y: motion && hover.wrappedValue ? -2 : 0)
        .animation(motion ? GlassMotion.selection : nil, value: hover.wrappedValue)
        .onHover {
            hover.wrappedValue = $0
            if !$0 { copied.wrappedValue = "" }
        }
    }
}
