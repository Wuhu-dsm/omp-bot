import SwiftUI

/// Preserve the existing menu, target/action routing and responder chain through layout changes.
private struct ComposerAction: NSViewRepresentable {
    let button: Action

    // SwiftUI resets a directly hosted NSButton to its environment's enabled state on mount.
    // Keep Composer in charge of the button, including when readiness precedes layout.
    func makeNSView(context: Context) -> NSView {
        let host = NSView()
        button.frame = host.bounds
        button.autoresizingMask = [.width, .height]
        host.addSubview(button)
        return host
    }
    func updateNSView(_ host: NSView, context: Context) {}
}

struct ComposerBar: View {
    let usage: UsageState?
    let examples: Action
    let send: Action
    let model: String
    let chatOnly: Bool
    let choose: (() -> Void)?
    let motion: Bool
    let enqueue: () -> Void
    let steer: (() -> Void)?
    let palette: Palette
    let dark, glass: Bool

    var permission: String { chatOnly ? "纯对话" : "需确认" }

    var body: some View {
        HStack(spacing: 8) {
            ComposerAction(button: examples).frame(width: 30, height: 30)
            let badge = GlassBadge(title: model, symbol: "shippingbox", palette: palette,
                                   style: choose == nil ? .information : .model, glass: glass)
            Group {
                if let choose {
                    Button(action: choose) { badge.frame(height: 30) }
                        .buttonStyle(GlassPress(motion: motion))
                        .help("选择会话模型 · " + model)
                        .accessibilityLabel("当前模型，\(model)")
                } else {
                    badge
                }
            }.frame(maxWidth: 182, alignment: .leading)
            Spacer(minLength: 0)
            HStack(spacing: 5) {
                Image(systemName: chatOnly ? "bubble.left" : "checkmark.shield")
                ViewThatFits(in: .horizontal) {
                    Text(permission).fixedSize()
                    Color.clear.frame(width: 0, height: 0)
                }
            }
            .foregroundStyle(Color(nsColor: glass ? palette.ink : palette.secondary))
            .font(.glass(.caption))
            .shadow(color: Color(nsColor: palette.stock).opacity(glass ? 0.32 : 0), radius: 0.5, y: 1)
            .padding(.horizontal, 6)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(chatOnly ? "纯对话，工具已关闭" : "工具执行前需确认")
            if let steer {
                Menu {
                    Button("当前轮次结束后发送 ↩", action: enqueue)
                    Button("本轮插话 ⌥ ↩", action: steer)
                } label: {
                    Image(systemName: "text.badge.plus")
                        .font(.system(size: 15)).frame(width: 26, height: 28)
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
                .help("待发消息 · 回车续发，⌥ 回车插话")
            }
            if let usage { UsageRing(meter: usage, palette: palette) }
            ComposerAction(button: send).frame(width: 32, height: 32)
        }
        .padding(.horizontal, 10)
        .environment(\.colorScheme, dark ? .dark : .light)
    }
}

struct AttachmentStrip: View {
    @ObservedObject var shelf: AttachmentShelf
    let motion: Bool
    let palette: Palette
    let dark, glass: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            if shelf.failed || shelf.blocked {
                HStack {
                    Label(shelf.blocked ? "请选择支持图片的模型" : "失败项不会发送", systemImage: "exclamationmark.triangle")
                    if shelf.failed {
                        Button("移除失败项") { shelf.removeFailed() }
                            .padding(.horizontal, 6).buttonStyle(GlassPress(motion: motion))
                    }
                }.font(.glass(.caption)).foregroundStyle(.secondary).frame(height: 18)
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
                                    if let reason = item.failure { Text(reason).foregroundStyle(.secondary) }
                                }.padding(.leading, 6).padding(.trailing, 3).frame(height: 30)
                            }.disabled(item.failure != nil || item.queuedImage != nil)
                            .contextMenu {
                                if item.previewURL != nil {
                                    Button("编辑文本…") { shelf.edit?(item) }
                                    Button("展开到输入框") { shelf.expand?(item) }
                                }
                            }
                            Button { shelf.remove?(item) } label: {
                                Image(systemName: "xmark").frame(width: 23, height: 27)
                            }.help("移除第 \(item.id) 项")
                        }
                        .font(.glass(.captionStrong))
                        .buttonStyle(GlassPress(motion: motion, radius: 10))
                        .background {
                            if glass { Capsule().systemGlass() }
                            else { GlassInset(palette: palette) }
                        }
                    }
                }
            }.frame(height: 32)
        }.frame(maxWidth: .infinity, alignment: .leading)
            .foregroundStyle(Color(nsColor: palette.ink))
            .environment(\.colorScheme, dark ? .dark : .light)
    }
}
