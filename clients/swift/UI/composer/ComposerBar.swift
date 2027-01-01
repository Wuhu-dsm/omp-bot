import SwiftUI

/// Preserve native dispatch and the responder chain through layout changes.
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
    let addFile: Action
    let send: Action
    let model: String
    let choose: (() -> Void)?
    let canChoose, motion: Bool
    let palette: Palette
    let dark: Bool
    var badge = ModelBadge()
    let look: DesktopAppearance

    let mainDraft: Bool
    let focus, active: Tool?
    let canInspect, sendVisible, canDictate: Bool
    let permission: ComposerPermission
    let onPermissions, onSpeak: () -> Void
    var heldContext: UsageRing.Held?

    func toolRow(for width: CGFloat) -> some View {
        let layout = Layout(width: width, context: usage != nil, permission: permission.title)
        return HStack(spacing: 4) {
            if mainDraft { modelButton(layout) }
            Spacer(minLength: 0)
            if mainDraft {
                permissionButton(layout)
                if let usage { contextButton(usage, layout) }
            }
            Button(action: onSpeak) {
                NianGaoSymbol(.microphone, look, size: 18).frame(width: 32, height: 32)
            }
            .buttonStyle(press)
            .foregroundStyle(Color(nsColor: canDictate ? palette.ink : palette.faint))
            .disabled(!canDictate)
            .accessibilityLabel("系统听写")
            .help("使用系统听写")
        }
        .font(.desktop(.label, size: 12.5))
        .foregroundStyle(Color(nsColor: palette.ink))
        .allowsHitTesting(heldContext == nil)
        .accessibilityHidden(heldContext != nil)
    }

    var body: some View {
        GeometryReader { proxy in
            ZStack(alignment: .trailing) {
                HStack(spacing: 4) {
                    ComposerAction(button: addFile).frame(width: 32, height: 32)
                    toolRow(for: proxy.size.width)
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
