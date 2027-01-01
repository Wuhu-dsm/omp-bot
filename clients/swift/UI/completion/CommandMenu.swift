import Foundation
import OmpClient

struct CompletionItem {
    let value, title, detail, icon: String
    var disabled = false
    var status = ""
    var context = ""
    var mention: MentionPage.Item?

    init(_ value: String, _ detail: String, _ icon: String, title: String? = nil,
         disabled: Bool = false, status: String = "", context: String = "") {
        self.value = value
        self.title = title ?? (value.hasPrefix("/") ? String(value.dropFirst()) : value)
        self.detail = detail
        self.icon = icon
        self.disabled = disabled
        self.status = status
        self.context = context
    }
}

enum DesktopCommand: String, CaseIterable {
    case usage = "/usage", aside = "/btw", prediction = "/prediction"
    case overview = "/usage show", context = "/usage context"

    var parent: Self? { self == .overview || self == .context ? .usage : nil }
    var hasChildren: Bool { self == .usage }

    static func isAction(_ input: String) -> Bool {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.hasPrefix("/"), let command = Self(rawValue: text) else { return false }
        return command != .aside
    }
}

struct CommandMenu {
    static let iconSize: CGFloat = 13
    static let rowHeight: CGFloat = 56
    static let heightLimit: CGFloat = 256
    let predictable, sentences: Bool
    var canAsk = true

    func item(_ command: DesktopCommand) -> CompletionItem {
        let gauge = "gauge.with.dots.needle.50percent", sentence = "text.cursor"
        let value = command.rawValue
        switch command {
        case .usage: return .init(value, "会话用量", gauge, status: "→")
        case .overview: return .init(value, "查看本次会话用量", gauge)
        case .context: return .init(value, "查看上下文占用", gauge)
        case .aside: return .init(value, "侧边聊天 · /btw 问题", "bubble.left.and.bubble.right",
                                  disabled: !canAsk, status: canAsk ? "" : "连接后可用")
        case .prediction:
            let hint = !predictable && !sentences ? "当前服务未开放预测请求" : "整句建议 · 开启后额外消耗模型用量"
            return .init(value, hint, sentence, disabled: !predictable && !sentences, status: sentences ? "已开" : "已关")
        }
    }

    func matching(_ token: String, parent: DesktopCommand? = nil) -> [CompletionItem] {
        let prefix = parent.map { $0.rawValue + " " } ?? token
        return DesktopCommand.allCases.filter {
            ($0.parent != nil) == prefix.contains(" ") && $0.rawValue.hasPrefix(prefix)
        }.map(item)
    }
}
