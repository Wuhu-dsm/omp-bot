import SwiftUI

/// Preserve the existing menu, target/action routing and responder chain through layout changes.
private struct ComposerAction: NSViewRepresentable {
    let button: Action

    func makeNSView(context: Context) -> Action { button }
    func updateNSView(_ button: Action, context: Context) {}
}

struct ComposerBar: View {
    let usage: UsageState
    let examples: Action
    let send: Action
    let model: String
    let chatOnly: Bool
    let choose: () -> Void
    let motion, active: Bool
    let enqueue, steer: () -> Void
    let palette: Palette
    let dark: Bool

    var permission: String { chatOnly ? "纯对话" : "需确认" }

    var body: some View {
        HStack(spacing: 8) {
            ComposerAction(button: examples).frame(width: 30, height: 30)
            Button(action: choose) {
                GlassBadge(title: model, symbol: "shippingbox", palette: palette)
            }
                .buttonStyle(GlassPress(motion: motion))
                .help("选择会话模型")
                .frame(maxWidth: 182, alignment: .leading)
                .accessibilityLabel("当前模型，\(model)")
            Spacer(minLength: 0)
            HStack(spacing: 5) {
                Image(systemName: chatOnly ? "bubble.left" : "checkmark.shield")
                ViewThatFits(in: .horizontal) {
                    Text(permission).fixedSize()
                    Color.clear.frame(width: 0, height: 0)
                }
            }
            .foregroundStyle(Color(nsColor: palette.secondary))
            .font(.system(size: 12, weight: .medium))
            .padding(.horizontal, 6)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(chatOnly ? "纯对话，工具已关闭" : "工具执行前需确认")
            if active {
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
            UsageRing(meter: usage, palette: palette)
            ComposerAction(button: send).frame(width: 32, height: 32)
        }
        .padding(.horizontal, 10)
        .environment(\.colorScheme, dark ? .dark : .light)
    }
}
