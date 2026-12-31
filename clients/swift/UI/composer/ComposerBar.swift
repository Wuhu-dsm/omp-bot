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
    let chatOnly, project: Bool
    let choose: (() -> Void)?
    let canChoose, motion: Bool
    let enqueue: () -> Void
    let steer: (() -> Void)?
    let palette: Palette
    let dark, glass: Bool
    var revoke: (() -> Void)?
    var automatic = false
    var badge = ModelBadge()
    var look: DesktopAppearance?
    var pickPreset: (() -> Void)?
    var canPickPreset = false

    var permission: String { project ? "本地项目" : chatOnly ? "纯对话" : "需确认" }

    var body: some View {
        HStack(spacing: 8) {
            ComposerAction(button: examples).frame(width: 30, height: 30)
            let current = GlassBadge(title: model, symbol: "cpu", palette: palette,
                                     style: choose == nil ? .information : .model, glass: glass,
                                     provider: badge.provider, look: look, dropsDown: choose != nil)
            Group {
                if let choose {
                    Button(action: choose) { current.frame(height: 30) }
                        .buttonStyle(GlassPress(motion: motion))
                        .disabled(!canChoose)
                        .help(canChoose ? "选择会话模型与思考档位 · \(model)" : model)
                        .accessibilityLabel("当前模型，\(model)")
                } else {
                    current
                }
            }.frame(maxWidth: project ? 240 : 182, alignment: .leading)
            if let pickPreset {
                let title = badge.preset ?? "预设"
                Button(action: pickPreset) {
                    GlassBadge(title: title, symbol: "square.3.layers.3d", palette: palette, glass: glass, modified: badge.modified)
                        .frame(maxWidth: 128, alignment: .leading)
                }
                .buttonStyle(GlassPress(motion: motion))
                .disabled(!canPickPreset)
                .help("切换角色预设 · /modelpreset")
                .accessibilityLabel("模型预设，" + title + (badge.modified ? "，已修改" : ""))
            }
            Spacer(minLength: 0)
            let shield = HStack(spacing: 5) {
                Image(systemName: chatOnly ? "bubble.left" : "checkmark.shield")
                    .symbolRenderingMode(.monochrome).font(.system(size: 13, weight: .medium))
                ViewThatFits(in: .horizontal) {
                    Text(permission).fixedSize()
                    Color.clear.frame(width: 0, height: 0)
                }
            }
            .foregroundStyle(Color(nsColor: palette.secondary))
            .font(.glass(.caption))
            .padding(.horizontal, 6)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(project ? "本地回环项目，写入前需确认" : chatOnly ? "纯对话，工具已关闭" : "工具执行前需确认")
            if let revoke {
                Menu {
                    Button("撤销本会话命令许可", action: revoke)
                } label: { shield }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .help("撤销本会话命令许可")
            } else { shield }
            if let steer {
                Menu {
                    if automatic { Text("回车侧问 · 连按两次回车插话") }
                    Button(automatic ? "当前轮次结束后发送" : "当前轮次结束后发送 ↩", action: enqueue)
                    Button("本轮插话 ⌥ ↩", action: steer)
                } label: {
                    Image(systemName: "text.badge.plus")
                        .symbolRenderingMode(.monochrome).font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Color(nsColor: palette.secondary)).frame(width: 26, height: 28)
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
                .accessibilityLabel("待发消息与插话")
                .help(automatic ? "回车侧问 · 连按两次回车或 ⌥ 回车插话" : "待发消息 · 回车续发，⌥ 回车插话")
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
                    Label(shelf.blocked ? shelf.blockReason : "失败项不会发送", systemImage: "exclamationmark.triangle")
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
                            }.help("移除第 \(item.id) 项").accessibilityLabel("移除第 \(item.id) 项")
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
