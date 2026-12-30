import SwiftUI
import OmpClient

final class StatusBar: Plane {
    private let theme: DesktopAppearance
    private let tint = CAGradientLayer()
    private let gleam = CAGradientLayer()
    private let divider = CALayer()
    let model = ActionLabel()
    let usageButton: Action
    let usage: UsageState
    weak var contextAnchor: NSView?
    private(set) var overlay: UsageOverlay?
    private var conversation: String?
    let memory = ActionLabel()
    private var hostNotice = false

    init(_ theme: DesktopAppearance, usage: UsageState) {
        self.usage = usage
        usageButton = Action(theme, "查看用量")
        self.theme = theme
        super.init(frame: .zero)
        wantsLayer = true
        for finish in [tint, gleam, divider] { layer?.addSublayer(finish) }
        gleam.startPoint = CGPoint(x: 0, y: 0.5)
        gleam.endPoint = CGPoint(x: 1, y: 0.5)
        gleam.locations = [0, 0.09, 0.46, 1]
        model.set("用量 · 正在连接", symbol: "gauge.with.dots.needle.50percent")
        usageButton.perform = { [weak self] in self?.showUsage() }
        usage.onContext = { [weak self] in self?.showUsage(.context) }
        memory.set("", symbol: "memorychip")
        model.install(usageButton)
        install(model, memory)
        apply()
    }

    required init?(coder: NSCoder) { nil }

    func setUsage(_ report: UsageReport?, for name: String?) {
        if name != conversation {
            closeUsage(restoreFocus: false)
            conversation = name
            usage.prediction = nil
        }
        if usage.report != report {
            usage.report = report
            overlay?.needsLayout = true
        }
    }

    func showUsage(_ section: UsageState.Section = .overview) {
        guard let workspace = window?.contentView as? Workspace, workspace.state.approval == nil,
              workspace.state.review == nil, !workspace.backdrop.coveredByPanel else { return }
        workspace.completions.dismiss()
        usage.section = section
        let panel = UsageOverlay(theme, meter: usage, anchor: contextAnchor)
        panel.onDismiss = { [weak self, weak panel] in
            guard let self, let panel, overlay === panel else { return }
            closeUsage()
        }
        overlay = panel
        panel.frame = workspace.bounds
        panel.autoresizingMask = [.width, .height]
        workspace.addSubview(panel)
        panel.layoutSubtreeIfNeeded()
        window?.makeFirstResponder(nil)
        usage.isPresented = true
        usage.load()
    }

    func closeUsage(restoreFocus: Bool = true) {
        guard let panel = overlay else { return }
        overlay = nil
        usage.isPresented = false
        usage.dismiss()
        panel.removeFromSuperview()
        if restoreFocus, let window, let workspace = window.contentView as? Workspace,
           workspace.editor.input.isEditable, !workspace.editor.input.isHiddenOrHasHiddenAncestor {
            window.makeFirstResponder(workspace.editor.input)
        }
    }

    func apply() {
        overlay?.apply()
        // Tint the same continuous surface. A soft bevel distinguishes the footer from navigation.
        let p = theme.palette, dark = theme.isDark
        let contrast = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
        if !theme.hasScenery && !dark {
            let top = p.statusBar.blended(withFraction: 0.20, of: .white) ?? p.statusBar
            let bottom = p.statusBar.blended(withFraction: 0.36, of: p.stock) ?? p.statusBar
            tint.colors = [top.cgColor, p.statusBar.cgColor, bottom.cgColor]
        } else if theme.usesGlass {
            // The navigation surface already carries the shared tint.
            tint.colors = [p.shine.withAlphaComponent(0.05).cgColor, NSColor.clear.cgColor,
                           p.chrome.withAlphaComponent(0.04).cgColor]
        } else {
            let light = NSColor.white.withAlphaComponent(dark ? 0.09 : 0.35)
            let base = (dark ? NSColor.black : p.stock).withAlphaComponent(dark ? 0.20 : 0.38)
            tint.colors = [light.cgColor, p.statusBar.withAlphaComponent(0.15).cgColor, base.cgColor]
        }
        tint.locations = [0, 0.32, 1]
        let edge = contrast ? p.ink : NSColor.white
        gleam.colors = [0.06, dark ? 0.24 : 0.66, 0.14, 0.03].map { edge.withAlphaComponent($0).cgColor }
        divider.backgroundColor = (contrast ? p.ink : p.border).cgColor
        model.apply(theme)
        usageButton.needsDisplay = true
        memory.isHidden = !theme.options.controls.showMemory
        divider.isHidden = memory.isHidden
        memory.apply(theme, role: .caption, attention: hostNotice)
        needsLayout = true
    }

    func modelName(_ name: String, selected: Bool = true) {
        model.value = selected ? "用量" : "用量 · " + name
        usageButton.identify("查看用量 · " + name)
        needsLayout = true
    }

    func update(_ service: ServiceInfo?, connected: Bool) {
        let info = connected ? service : nil
        modelName(info?.model ?? (connected ? "未配置" : "未连接"), selected: info?.model != nil)
        let notice = info == nil || info?.stopping == true
        if notice != hostNotice {
            hostNotice = notice
            memory.apply(theme, role: .caption, attention: notice)
        }
        let client = Self.resident().map { "\($0) MiB" } ?? "未知"
        let server: String
        if let info {
            if info.stopping { server = "正在停止" }
            else if !info.running { server = "待机" }
            else { server = info.memoryMiB.map { "\($0) MiB" } ?? "运行中" }
        } else { server = "未连接" }
        memory.value = "客户端 \(client) · 宿主 \(server)"
        memory.toolTip = memory.value + "。宿主待机时执行进程未驻留，仍可浏览会话。"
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
        let width = min(max(80, bounds.width - (memory.isHidden ? 28 : 340)), model.idealWidth)
        model.place(14, 1, width, 28)
        usageButton.frame = model.bounds
        memory.place(width + 38, 1, min(memory.idealWidth, bounds.width - width - 48), 28)
        tint.frame = bounds
        gleam.frame = CGRect(x: 0, y: 0, width: bounds.width, height: 1)
        divider.frame = CGRect(x: width + 25, y: 9, width: 1, height: 12)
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
        install(text, dismiss)
        dismiss.perform = { [weak self] in self?.present(nil) }
        isHidden = true
        apply()
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        layer?.backgroundColor = theme.palette.chrome.cgColor
        layer?.borderWidth = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast ? 1 : 0
        layer?.borderColor = theme.palette.error.cgColor
        layer?.shadowColor = theme.palette.shadow.cgColor
        layer?.shadowRadius = 7
        layer?.shadowOpacity = 0.12
        text.font = theme.font(.label)
        text.textColor = theme.palette.error
        dismiss.needsDisplay = true
    }

    private var modelNotice = false

    func clearModelNotice() {
        if modelNotice { present(nil) }
    }

    func present(_ value: String?, forModel: Bool = false) {
        modelNotice = forModel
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
