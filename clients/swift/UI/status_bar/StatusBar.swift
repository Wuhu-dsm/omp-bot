import SwiftUI
import OmpClient

final class StatusBar: Plane {
    private let theme: DesktopAppearance
    private let topRule = CALayer()
    private let divider = CALayer()
    let model = ActionLabel()
    let usageButton: Action
    let usage: UsageState
    weak var contextAnchor: NSView?
    private(set) var overlay: UsageOverlay?
    private var conversation: String?
    private var selection: NSRange?
    let memory = ActionLabel()
    private var hostNotice = false

    init(_ theme: DesktopAppearance, usage: UsageState) {
        self.usage = usage
        usageButton = Action(theme, "查看用量")
        self.theme = theme
        super.init(frame: .zero)
        wantsLayer = true
        layer?.addSublayer(topRule)
        layer?.addSublayer(divider)
        model.set("用量 · 正在连接", image: NianGaoIcon.gauge.image(theme, size: 16))
        usageButton.perform = { [weak self] in self?.showUsage() }
        usage.onContext = { [weak self] in self?.showUsage(.context) }
        memory.set("", image: NianGaoIcon.chip.image(theme, size: 16))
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
            overlay?.reportChanged()
        }
    }

    func showUsage(_ section: UsageState.Section = .overview) {
        guard let workspace = window?.contentView as? Workspace, workspace.state.approval == nil,
              section != .context || !workspace.editor.holdingSessionTools && !workspace.editor.input.hasMarkedText(),
              workspace.state.review == nil, !workspace.backdrop.coveredByPanel else { return }
        workspace.completions.dismiss()
        usage.section = section
        let panel = UsageOverlay(theme, meter: usage, anchor: contextAnchor)
        panel.onDismiss = { [weak self, weak panel] in
            guard let self, let panel, overlay === panel else { return }
            closeUsage()
        }
        overlay = panel
        if section == .context {
            selection = workspace.editor.input.selectedRange()
            workspace.editor.anchor = panel
        }
        panel.frame = workspace.bounds
        panel.autoresizingMask = [.width, .height]
        workspace.addSubview(panel)
        panel.layoutSubtreeIfNeeded()
        window?.makeFirstResponder(nil)
        usage.isPresented = true
        usage.load()
    }

    func escapeUsage() {
        if let overlay, let expanded = overlay.expanded { overlay.toggle(expanded) }
        else { closeUsage() }
    }

    func closeUsage(restoreFocus: Bool = true) {
        guard let panel = overlay else { return }
        overlay = nil
        usage.isPresented = false
        usage.dismiss()
        if let workspace = window?.contentView as? Workspace, workspace.editor.anchor === panel {
            workspace.editor.anchor = nil
        }
        panel.removeFromSuperview()
        if restoreFocus, let window, let workspace = window.contentView as? Workspace,
           workspace.editor.input.isEditable, !workspace.editor.input.isHiddenOrHasHiddenAncestor {
            let input = workspace.editor.input
            window.makeFirstResponder(input)
            if let selection, NSMaxRange(selection) <= input.string.utf16.count { input.setSelectedRange(selection) }
        }
        selection = nil
    }

    func apply() {
        overlay?.apply()
        let p = theme.palette
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer?.backgroundColor = p.statusBar.cgColor
        topRule.backgroundColor = p.line.cgColor
        divider.backgroundColor = p.line.cgColor
        CATransaction.commit()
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
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        topRule.frame = CGRect(x: 0, y: 0, width: bounds.width, height: 1)
        divider.frame = CGRect(x: width + 25, y: 9, width: 1, height: 12)
        CATransaction.commit()
    }
}

final class Banner: Plane {
    let dismiss: Action
    let text = caption()
    private let theme: DesktopAppearance
    var onLayout: (() -> Void)?

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        dismiss = Action(theme, "关闭提示")
        super.init(frame: .zero)
        wantsLayer = true
        dismiss.image = NianGaoIcon.close.image(theme, size: 18)
        layer?.cornerCurve = .continuous
        layer?.cornerRadius = DesktopMetrics.controlRadius
        install(text, dismiss)
        dismiss.perform = { [weak self] in self?.present(nil) }
        isHidden = true
        apply()
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        layer?.backgroundColor = theme.palette.panel.cgColor
        layer?.borderWidth = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast ? DesktopStroke.contrast : DesktopStroke.none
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
