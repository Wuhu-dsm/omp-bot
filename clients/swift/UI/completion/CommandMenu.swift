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

struct CommandMenu {
    static let iconSize: CGFloat = 15
    static let rowHeight: CGFloat = 32
    let hasModel, searchable, interruptible, predictable, sentences: Bool
    var canAsk = true

    func matching(_ token: String) -> [CompletionItem] {
        let gauge = "gauge.with.dots.needle.50percent"
        let sentence = "text.cursor"
        let items: [CompletionItem]
        if token.hasPrefix("/usage ") {
            items = [.init("/usage show", "查看本次会话用量", gauge),
                     .init("/usage context", "查看上下文占用", gauge)]
        } else if token.hasPrefix("/prediction ") {
            items = [.init("/prediction on", !predictable ? "当前服务未开放预测请求" : "开启整句建议 · 额外消耗模型用量",
                           sentence, disabled: !predictable),
                     .init("/prediction off", "关闭整句建议", sentence)]
        } else {
            items = [
                .init("/usage", "会话用量", gauge, status: "→"),
                .init("/btw", "侧边聊天 · /btw 问题", "bubble.left.and.bubble.right",
                      disabled: !canAsk, status: canAsk ? "" : "连接后可用"),
                .init("/model", "选择会话模型", "shippingbox", disabled: !hasModel),
                .init("/help", "快捷键", "questionmark.circle", status: "F1"),
                .init("/history", "搜索输入历史", "clock.arrow.circlepath", status: "⌘ R"),
                .init("/session", "切换会话", "rectangle.stack", status: "⌘ K"),
                .init("/new", "新建会话", "square.and.pencil"),
                .init("/theme", "切换明暗主题", "sun.max"),
                .init("/appearance", "外观设置", "paintbrush"),
                .init("/sidebar", "切换侧边栏", "sidebar.left", status: "⌘ B"),
                .init("/thinking", "展开或收起思考", "brain", status: "⌘ T"),
                .init("/service", "会话与服务", "info.circle"),
                .init("/search", "搜索当前会话", "magnifyingglass", disabled: !searchable),
                .init("/prediction", "整句建议 · 额外消耗模型用量", sentence, status: sentences ? "已开 →" : "已关 →"),
                .init("/stop", "中断执行", "stop.circle", disabled: !interruptible,
                      status: interruptible ? "Esc" : "无执行中任务")
            ]
        }
        return items.filter { $0.value.hasPrefix(token) }
    }
}
