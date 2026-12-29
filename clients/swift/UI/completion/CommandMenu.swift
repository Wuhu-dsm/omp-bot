import Foundation

struct CompletionItem {
    let value, title, detail, icon: String
    var disabled = false
    var status = ""

    init(_ value: String, _ detail: String, _ icon: String, title: String? = nil,
         disabled: Bool = false, status: String = "") {
        self.value = value
        self.title = title ?? (value.hasPrefix("/") ? String(value.dropFirst()) : value)
        self.detail = detail
        self.icon = icon
        self.disabled = disabled
        self.status = status
    }
}

enum DesktopCommand: String, CaseIterable {
    case usage = "/usage", aside = "/btw", prediction = "/prediction", model = "/model", stop = "/stop"
    case overview = "/usage show", context = "/usage context"
    case enable = "/prediction on", disable = "/prediction off"

    var parent: Self? {
        switch self {
        case .overview, .context: .usage
        case .enable, .disable: .prediction
        default: nil
        }
    }

    var hasChildren: Bool { self == .usage || self == .prediction }

    static func isAction(_ input: String) -> Bool {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.hasPrefix("/"), let command = Self(rawValue: text) else { return false }
        return command != .aside
    }
}

struct CommandMenu {
    static let iconSize: CGFloat = 15
    static let rowHeight: CGFloat = 32
    let hasModel, interruptible, predictable, sentences: Bool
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
        case .prediction: return .init(value, "整句建议", sentence, status: sentences ? "已开 →" : "已关 →")
        case .enable: return .init(value, predictable ? "开启整句建议 · 额外消耗模型用量" : "当前服务未开放预测请求",
                                   sentence, disabled: !predictable)
        case .disable: return .init(value, "关闭整句建议", sentence)
        case .model: return .init(value, "选择会话模型", "shippingbox", disabled: !hasModel)
        case .stop: return .init(value, "中断执行", "stop.circle", disabled: !interruptible,
                                 status: interruptible ? "Esc" : "无执行中任务")
        }
    }

    func matching(_ token: String, parent: DesktopCommand? = nil) -> [CompletionItem] {
        let prefix = parent.map { $0.rawValue + " " } ?? token
        return DesktopCommand.allCases.filter {
            ($0.parent != nil) == prefix.contains(" ") && $0.rawValue.hasPrefix(prefix)
        }.map(item)
    }
}
