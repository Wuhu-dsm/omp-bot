import SwiftUI
import OmpClient

struct QueueCard: View {
    let rows: [QueueItem]
    let collapsed, busy: Bool
    let editing: QueueItem?
    let theme: DesktopAppearance
    let retry: Bool
    let act: (Operation, String?) -> Void

    enum Operation { case toggle, advance, edit, remove, cancel, retry }

    private func button(_ title: String, _ symbol: String, _ operation: Operation, _ id: String?) -> some View {
        Button { act(operation, id) } label: {
            Image(systemName: symbol).font(.system(size: 13, weight: .medium))
                .frame(width: 28, height: 28)
        }
        .help(title).accessibilityLabel(title)
        .buttonStyle(GlassPress(motion: theme.animatesControls))
        .disabled(busy)
    }

    private var header: some View {
        HStack(spacing: 8) {
            Text(editing == nil ? "待发消息" : "编辑待发消息").fontWeight(.medium)
            if let editing {
                if editing.images > 0 { Text("已有 \(editing.images) 张图片，可继续添加").foregroundStyle(.secondary) }
                Spacer()
                button("取消编辑", "xmark", .cancel, nil)
            } else {
                Text(String(rows.count)).font(.caption.weight(.medium))
                    .padding(.horizontal, 7).padding(.vertical, 2)
                    .background(Color(nsColor: theme.palette.picked), in: Capsule())
                Text(rows.first?.mode == .steer ? "本轮插话" : "当前轮次结束后发送")
                    .foregroundStyle(Color(nsColor: theme.palette.secondary))
                Spacer()
                button(collapsed ? "展开待发消息" : "折叠待发消息", collapsed ? "chevron.up" : "chevron.down", .toggle, nil)
            }
        }.lineLimit(1).frame(height: 34)
    }

    private func row(_ item: QueueItem) -> some View {
        HStack(spacing: 4) {
            Text(ProtectedPaste.matches(item.text) ? "含敏感内容" : item.text)
                .lineLimit(1).truncationMode(.tail)
            Spacer(minLength: 2)
            if item.images > 0 {
                Label(String(item.images), systemImage: "photo").font(.caption).foregroundStyle(.secondary)
            }
            if item.mode == .steer { Text("插话").font(.caption).foregroundStyle(.secondary) }
            button("提前发送", "arrow.up.to.line", .advance, item.id).disabled(item.mode == .steer)
            button("编辑", "pencil", .edit, item.id)
            button("撤回", "trash", .remove, item.id)
        }
        .frame(height: 32)
        .accessibilityElement(children: .contain)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if retry {
                Button { act(.retry, nil) } label: {
                    Label(busy ? "正在重试…" : "重新发送", systemImage: "arrow.clockwise")
                        .padding(.horizontal, 10).frame(height: 30)
                }
                .disabled(busy)
                .buttonStyle(GlassPress(motion: theme.animatesControls))
                .help("重新发送失败的消息（F5 或 ⌥ R）")
            }
            if !rows.isEmpty {
                header
                if !collapsed && editing == nil {
                    ScrollView(.vertical) {
                        VStack(spacing: 0) {
                            ForEach(rows) { item in row(item) }
                        }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(.horizontal, 12)
        .font(.system(size: 13))
        .foregroundStyle(Color(nsColor: theme.palette.ink))
        .environment(\.colorScheme, theme.isDark ? .dark : .light)
    }
}
