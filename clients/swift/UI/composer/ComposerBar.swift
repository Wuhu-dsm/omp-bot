import SwiftUI

/// Preserve the existing menu, target/action routing and responder chain through layout changes.
private struct ComposerAction: NSViewRepresentable {
    let button: Action

    // SwiftUI resets a directly hosted NSButton to its environment's enabled state on mount.
    // Keep Composer in charge of the button, including when readiness precedes layout.
    func makeNSView(context: Context) -> NSView {
        let host = Plane()
        host.passesClicks = true
        button.frame = host.bounds
        button.autoresizingMask = [.width, .height]
        host.addSubview(button)
        return host
    }
    func updateNSView(_ host: NSView, context: Context) {}
}

struct ModelBadge: Equatable {
    var provider, preset: String?
    var modified = false
    var selectable = false
}

struct ComposerBar: View {
    let usage: UsageState?
    let examples: Action
    let send: Action
    let model: String
    let project: Bool
    let choose: (() -> Void)?
    let canChoose, motion: Bool
    let enqueue: () -> Void
    let steer: (() -> Void)?
    let palette: Palette
    let dark: Bool
    var revoke: (() -> Void)?
    var automatic = false
    var badge = ModelBadge()
    let look: DesktopAppearance
    var pickPreset: (() -> Void)?
    var canPickPreset = false

    let expanded, sendVisible, canDictate: Bool
    var progress: CGFloat

    // Wait for the text baseline to clear the action row. Derive both opacity
    // and offset from the actual tray, including resize and mid-flight reversal.
    var toolOpacity: CGFloat {
        let t = min(1, max(0, (progress - 0.5) * 2))
        return t * t * (3 - 2 * t)
    }
    let onPermissions, onSpeak: () -> Void

    var permission: String { project ? "本地项目" : "需确认" }
    var explanation: String {
        project ? "本地项目，写入前需确认" : "工具执行前需确认"
    }

    private var press: DesktopPress { DesktopPress(motion: motion, radius: 16, palette: palette) }

    private func permissions(_ showTitle: Bool) -> some View {
        Button(action: onPermissions) {
            HStack(spacing: 5) {
                NianGaoSymbol(.shield, look, size: 18)
                if showTitle { Text(permission).fixedSize() }
            }
            .padding(.horizontal, showTitle ? 9 : 0)
            .frame(minWidth: 32, minHeight: 32)
        }
        .buttonStyle(press)
        .accessibilityLabel("工具权限，" + explanation)
        .help(explanation + (revoke == nil ? "" : " · 可撤销本会话命令许可"))
    }

    private func modelLabel(_ space: CGFloat) -> some View {
        let wide = space >= 108
        let title = ceil((model as NSString).size(withAttributes: [.font: look.font(.label)]).width)
        let width: CGFloat = wide ? min(space, title + (choose == nil ? 40 : 59)) : 32
        return HStack(spacing: 5) {
            NianGaoSymbol(.model, look, size: 18)
            if wide {
                Text(model).lineLimit(1).truncationMode(.middle)
                if choose != nil { NianGaoSymbol(.down, look, size: 14) }
            }
        }
        .padding(.horizontal, wide ? 8 : 0)
        .frame(width: width, height: 32)
    }

    @ViewBuilder private func models(_ width: CGFloat) -> some View {
        if let choose {
            Button(action: choose) { modelLabel(width) }
                .buttonStyle(press)
                .disabled(!canChoose)
                .help(canChoose ? "选择会话模型与思考档位 · \(model)" : model)
                .accessibilityLabel("当前模型，\(model)")
        } else {
            modelLabel(width).help(model).accessibilityLabel("当前模型，\(model)")
        }
    }

    @ViewBuilder private var supplemental: some View {
        if let steer {
            Menu {
                if automatic { Text("回车侧问 · 连按两次回车插话") }
                Button(automatic ? "当前轮次结束后发送" : "当前轮次结束后发送 ↩", action: enqueue)
                Button("本轮插话 ⌥ ↩", action: steer)
            } label: {
                NianGaoSymbol(.msgReply, look, size: 18).frame(width: 28, height: 32)
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .frame(width: 28)
            .accessibilityLabel("待发消息与插话")
            .help(automatic ? "回车侧问 · 连按两次回车或 ⌥ 回车插话" : "待发消息 · 回车续发，⌥ 回车插话")
        }
        if let pickPreset {
            let title = badge.preset ?? "预设"
            Button(action: pickPreset) {
                NianGaoSymbol(.paw, look, size: 18)
                    .foregroundStyle(Color(nsColor: badge.modified ? palette.accent : palette.ink))
                    .frame(width: 32, height: 32)
            }
            .buttonStyle(press)
            .disabled(!canPickPreset)
            .help("切换角色预设 · \(title) · /modelpreset")
            .accessibilityLabel("模型预设，" + title + (badge.modified ? "，已修改" : ""))
        }
    }

    private func tools(_ width: CGFloat) -> some View {
        // Leave room for every concurrent action, including the stop button.
        // Remove the two text labels before shrinking the pointer targets.
        let gap: CGFloat = width < 360 ? 1 : 4
        let other: CGFloat = (usage == nil ? 0 : 32 + gap) + (pickPreset == nil ? 0 : 32 + gap)
        let fixed = 26 + 32 * 3 + gap * 3 + (sendVisible ? 36 : 0)
        let free = width - fixed - other - (steer == nil ? 0 : 28 + gap)
        let labels = free >= 240
        let remaining = min(200, max(32, free - (labels ? 100 : 32)))
        return HStack(spacing: gap) {
            permissions(labels)
            Spacer(minLength: 0)
            supplemental
            if let usage {
                UsageRing(meter: usage, palette: palette, motion: motion).frame(width: 32, height: 32)
            }
            models(remaining)
            Button(action: onSpeak) {
                NianGaoSymbol(.microphone, look, size: 18).frame(width: 32, height: 32)
            }
            .buttonStyle(press)
            .disabled(!canDictate)
            .accessibilityLabel("系统听写")
            .help("使用系统听写")
        }
        .font(.desktop(.label))
        .foregroundStyle(Color(nsColor: palette.ink))
        .opacity(toolOpacity)
        .offset(y: 4 * (1 - toolOpacity))
        .allowsHitTesting(expanded && toolOpacity > 0.5)
        .disabled(!expanded)
        .accessibilityHidden(!expanded)
    }

    var body: some View {
        GeometryReader { box in
            ZStack(alignment: .trailing) {
                HStack(spacing: 4) {
                    ComposerAction(button: examples).frame(width: 32, height: 32)
                    tools(box.size.width)
                }
                .padding(.trailing, sendVisible ? DesktopMetrics.sendSize + 4 : 0)
                .animation(motion ? .easeInOut(duration: 0.16) : nil, value: sendVisible)
                ComposerAction(button: send)
                    .frame(width: DesktopMetrics.sendSize, height: DesktopMetrics.sendSize)
                    .allowsHitTesting(sendVisible)
                    .accessibilityHidden(!sendVisible)
            }
            .padding(.horizontal, 13)
        }
        .environment(\.colorScheme, dark ? .dark : .light)
    }
}

struct AttachmentStrip: View {
    @ObservedObject var shelf: AttachmentShelf
    let motion: Bool
    let palette: Palette
    let dark: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            if shelf.failed || shelf.blocked {
                HStack {
                    Label(shelf.blocked ? shelf.blockReason : "失败项不会发送", systemImage: "exclamationmark.triangle")
                    if shelf.failed {
                        Button("移除失败项") { shelf.removeFailed() }
                            .padding(.horizontal, 6).buttonStyle(DesktopPress(motion: motion, palette: palette))
                    }
                }.font(.desktop(.caption)).foregroundStyle(Color(nsColor: palette.warning))
                    .lineLimit(1).frame(height: 18)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(shelf.visibleItems) { item in
                        HStack(spacing: 0) {
                            Button { shelf.open?(item) } label: {
                                HStack(spacing: 5) {
                                    if let data = item.image?.data, let thumbnail = NSImage(data: data) {
                                        Image(nsImage: thumbnail).resizable().scaledToFill()
                                            .frame(width: 22, height: 22).clipShape(RoundedRectangle(cornerRadius: 6))
                                    } else {
                                        Image(systemName: item.queuedImage != nil ? "photo" : item.failure == nil ? "doc.text" : "exclamationmark.circle")
                                    }
                                    Text("#\(item.id)  \(item.caption)").lineLimit(1).truncationMode(.middle).frame(maxWidth: 154)
                                    if let reason = item.failure { Text(reason).foregroundStyle(Color(nsColor: palette.error)) }
                                }.padding(.leading, 6).padding(.trailing, 3).frame(height: 30)
                            }.disabled(item.failure != nil || item.queuedImage != nil)
                            .contextMenu {
                                if item.previewURL != nil {
                                    Button("编辑文本…") { shelf.edit?(item) }
                                    Button("展开到输入框") { shelf.expand?(item) }
                                }
                            }
                            Button { shelf.remove?(item) } label: {
                                Image(systemName: "xmark").frame(width: 26, height: 28)
                            }.help("移除第 \(item.id) 项").accessibilityLabel("移除第 \(item.id) 项")
                        }
                        .font(.desktop(.captionStrong))
                        .buttonStyle(DesktopPress(motion: motion, radius: 15, palette: palette))
                        .background {
                            DesktopSurface(palette: palette, role: .panel, radius: 15)
                        }
                    }
                }
            }.frame(height: 32)
        }.frame(maxWidth: .infinity, alignment: .leading)
            .foregroundStyle(Color(nsColor: palette.ink))
            .environment(\.colorScheme, dark ? .dark : .light)
    }
}
