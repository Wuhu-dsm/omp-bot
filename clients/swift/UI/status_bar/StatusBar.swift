import AppKit
import OmpClient

final class StatusBar: Plane {
    private let theme: DesktopAppearance
    private let edge = CALayer()
    let model = ActionLabel()
    let memory = ActionLabel()

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        super.init(frame: .zero)
        wantsLayer = true
        model.set("用量 · 正在连接", symbol: "gauge.with.dots.needle.50percent")
        memory.set("", symbol: "memorychip")
        layer?.addSublayer(edge)
        install(model, memory)
        apply()
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        edge.backgroundColor = theme.palette.line.cgColor
        layer?.backgroundColor = theme.palette.statusBar.withAlphaComponent(1).cgColor
        model.apply(theme)
        memory.apply(theme)
        needsLayout = true
    }

    func update(_ info: ServiceInfo?, connected: Bool) {
        let name = info?.model ?? (connected ? "未配置" : "未连接")
        model.value = "用量 · " + name
        let client = Self.resident().map { "\($0) MiB" } ?? "未知"
        let server: String
        if let info {
            if info.stopping { server = "正在停止" }
            else if !info.running { server = "待机" }
            else { server = info.memoryMiB.map { "\($0) MiB" } ?? "运行中" }
        } else { server = "未连接" }
        memory.value = "客户端 \(client) · 宿主 \(server)"
        memory.toolTip = "驻留内存。宿主待机时执行进程未驻留，仍可浏览会话。"
        needsLayout = true
    }

    private static func resident() -> UInt64? {
        var info = mach_task_basic_info()
        var count = mach_msg_type_number_t(MemoryLayout.size(ofValue: info) / MemoryLayout<integer_t>.size)
        let capacity = Int(count)
        let status = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: capacity) {
                task_info(mach_task_self_, task_flavor_t(MACH_TASK_BASIC_INFO), $0, &count)
            }
        }
        return status == KERN_SUCCESS ? info.resident_size / 1_048_576 : nil
    }

    override func layout() {
        super.layout()
        edge.frame = CGRect(x: 0, y: 0, width: bounds.width, height: 1)
        let width = min(max(80, bounds.width - 340), model.idealWidth)
        model.place(14, 1, width, 28)
        memory.place(width + 30, 1, min(memory.idealWidth, bounds.width - width - 40), 28)
    }
}

final class Banner: Plane {
    let dismiss: Action
    let text = caption()
    private let theme: DesktopAppearance
    var onLayout: (() -> Void)?

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        dismiss = Action(theme, "关闭提示", icon: "xmark")
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = 10
        layer?.borderWidth = 1
        install(text, dismiss)
        dismiss.perform = { [weak self] in self?.present(nil) }
        isHidden = true
        apply()
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        layer?.backgroundColor = theme.palette.chrome.cgColor
        layer?.borderColor = theme.palette.error.withAlphaComponent(0.35).cgColor
        text.font = theme.font(13)
        text.textColor = theme.palette.error
        dismiss.needsDisplay = true
    }

    func present(_ value: String?) {
        text.stringValue = value ?? ""
        toolTip = value
        isHidden = value == nil
        onLayout?()
    }

    override func layout() {
        super.layout()
        text.place(14, 10, bounds.width - 58, 20)
        dismiss.place(bounds.width - 36, 5, 28, 28)
    }
}
