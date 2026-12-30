import AppKit
import SwiftUI
import OmpClient

private let personalName = "Desk" + String(repeating: "w", count: 60)

@MainActor
private final class HubWindow {
    let root: URL
    let defaults: DesktopDefaults
    let look: DesktopAppearance
    let session = DesktopSession()
    let window: NSWindow
    var keys: ((NSEvent) -> Bool)?
    var destination: SettingsRoute?
    var closed = 0, refreshed = 0, claims = 0
    private var host: NSHostingView<AnyView>?
    private var redraw: (() -> AnyView)?

    init(root: URL, assets: URL, welcome: Bool) async throws {
        self.root = root
        defaults = DesktopDefaults(root: root)
        look = try DesktopAppearance(directory: assets, defaults: defaults)
        look.select(nil)
        if look.motion { look.toggleMotion() }
        window = ShellChecks.FocusedWindow(contentRect: NSRect(x: 0, y: 0, width: 1120, height: 700),
            styleMask: [.titled, .fullSizeContentView, .resizable], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        try await session.connect(root: root)
        if !welcome { try await session.select("hub") }
    }

    func finish() {
        window.contentView = nil
        window.close()
        session.disconnect()
    }

    func load(roles: Bool = false, action: String? = nil, name: String = "") async throws -> ModelWorkspace {
        var context = SettingsContext(session: session, look: look, defaults: defaults, editing: { [unowned self] in
            if session.selection == nil {
                claims += 1
                try await session.select("hub")
            }
            guard let connection = session.connection, let id = session.selection, session.access == .edit
            else { throw ClientError.readOnly }
            return (connection, id)
        }, show: { [weak self] route in self?.destination = route }, close: { [weak self] in self?.closed += 1 }, refresh: { [weak self] in self?.refreshed += 1 })
        context.settingsKeys = { [weak self] callback in self?.keys = callback }
        let scene: AnyView, model: ModelWorkspace
        if let action {
            let menu = ModelPresetView(context: context, action: action, name: name)
            model = menu.workspace
            scene = AnyView(menu)
        } else {
            let hub = ModelHubView(context: context, roles: roles)
            model = hub.workspace
            scene = AnyView(hub)
        }
        let content = { [look] in AnyView(scene.background(GlassSurface(look, radius: 20))
            .environment(\.accessibilityEnabled, true)
            .environment(\.colorScheme, look.isDark ? .dark : .light)) }
        redraw = content
        let viewer = NSHostingView(rootView: content())
        viewer.matchContainer()
        window.contentView = viewer
        host = viewer
        resize(action == nil ? 1120 : 810, action == nil ? 700 : 380)
        try await wait { self.keys != nil && (model.page != nil || model.stale) && !model.loading }
        try check(!window.isVisible && model.valid && model.page != nil, model.message ?? "hub did not mount")
        return model
    }

    func resize(_ width: CGFloat, _ height: CGFloat) {
        window.setContentSize(.init(width: width, height: height))
        host?.layoutSubtreeIfNeeded()
    }

    func raster(_ id: String, regions: [ClosedRange<Int>]) async throws -> Int {
        guard let host else { throw InspectionFailure("missing model panel") }
        host.layoutSubtreeIfNeeded()
        try await Task.sleep(for: .milliseconds(140))
        host.layoutSubtreeIfNeeded()
        guard !window.isVisible, let pixels = host.bitmapImageRepForCachingDisplay(in: host.bounds) else {
            throw InspectionFailure("native model panel not rendered")
        }
        host.cacheDisplay(in: host.bounds, to: pixels)
        let scale = CGFloat(pixels.pixelsWide) / host.bounds.width
        let expected = look.palette.ink.rgba
        var count = 0
        for range in regions {
            var marks = 0
            for x in stride(from: range.lowerBound, through: range.upperBound, by: 2) {
                for y in stride(from: 4, to: Int(host.bounds.height) - 4, by: 2) {
                    guard let color = pixels.colorAt(x: Int(CGFloat(x) * scale), y: Int(CGFloat(y) * scale)),
                          color.alphaComponent > 0.8 else { continue }
                    let diff = color.rgba - expected
                    if (diff * diff).sum() < 0.11 { marks += 1 }
                }
            }
            try check(marks > 22, "\(id) empty column \(range) \(marks)")
            count += marks
        }
        return count
    }

    func press(_ code: UInt16, _ value: String = "", _ modifiers: NSEvent.ModifierFlags = [], line: Int = #line) throws {
        try check(keys?(key(code, value, modifiers)) == true, "unhandled model key \(code) \(value)", line: line)
    }

    func enter(_ text: String, in model: ModelWorkspace) async throws {
        host?.layoutSubtreeIfNeeded()
        try await wait { self.window.firstResponder is NSTextView && model.field == .name }
        guard let field = window.firstResponder as? NSTextView else { throw InspectionFailure("no editable field") }
        field.insertText(text, replacementRange: NSRange(location: 0, length: field.string.utf16.count))
        try await wait { model.name == text }
    }

    // SwiftUI exposes local accessibility objects via the public AppKit
    // selectors. No system-wide automation or external process is involved.
    func button(_ label: String, activate: Bool = false, line: Int = #line) throws {
        guard let host, let node = panelControl(in: host, named: label)
        else { throw InspectionFailure("missing button " + label, line: line) }
        guard let bounds = node.accessibilityFrame?(), bounds.width > 0, bounds.height > 0
        else { throw InspectionFailure("empty button frame " + label, line: line) }
        try check(node.isAccessibilityEnabled?() == true, "disabled button " + label, line: line)
        let frame = host.accessibilityFrame()
        try check(frame.insetBy(dx: -1, dy: -1).contains(bounds),
                  "clipped button \(label) \(bounds) in \(frame)", line: line)
        if activate { try check(node.accessibilityPerformPress?() == true, "inactive " + label, line: line) }
        try check(!window.isVisible, "model panel was shown")
    }

    func checkFocus(_ focus: String, held: String, value: String, line: Int = #line) throws {
        guard let host else { throw InspectionFailure("missing model panel", line: line) }
        func button(_ hint: String) throws -> AnyObject {
            guard let item = panelControl(in: host, matching: {
                $0.accessibilityRole?() == .button && $0.accessibilityHelp?() == hint
            }) else { throw InspectionFailure("missing model option \(hint)", line: line) }
            return item
        }
        let focused = try button(focus), prior = try button(held)
        try check(focused.isAccessibilitySelected?() == true && prior.isAccessibilitySelected?() == false,
                  "expected only \(focus) selected after leaving \(held)", line: line)
        let priorValue: String = prior.accessibilityValue?() ?? ""
        let focusValue: String = focused.accessibilityValue?() ?? ""
        try check(priorValue == value && focusValue.isEmpty, "lost current state for \(held)", line: line)
    }

    func apply(_ model: ModelWorkspace) async throws {
        let old = closed
        try press(36, "\r", .command)
        try await wait { self.closed > old || model.stale }
        try check(!model.stale && closed == old + 1 && refreshed > 0, model.message ?? "application failed")
    }

    func move(to row: HubRow, in model: ModelWorkspace) throws {
        guard let target = model.rows.firstIndex(of: row), let from = model.rows.firstIndex(of: model.row)
        else { throw InspectionFailure("absent role \(row.id)") }
        for _ in 0..<abs(target - from) { try press(target > from ? 125 : 126) }
        try check(model.row == row, "wrong role cursor \(model.row.id)")
    }

    func select(_ modelID: String, in model: ModelWorkspace) throws {
        guard let target = model.choices.firstIndex(where: { $0.id == modelID }),
              let from = model.choices.firstIndex(where: { $0.selector == model.selected }) else {
            throw InspectionFailure("missing \(modelID) in \(model.choices.map(\.id))")
        }
        for _ in 0..<abs(target - from) { try press(target > from ? 125 : 126) }
        try check(model.selectedItem?.id == modelID, "moved to wrong model")
    }

    func pick(_ title: String, in model: ModelWorkspace) throws {
        guard let index = model.stripChoices.firstIndex(where: { $0.title == title && !$0.disabled }) else {
            throw InspectionFailure("missing action \(title)")
        }
        for _ in model.stripChoices.indices where model.cursor != index { try press(124) }
        try check(model.cursor == index, "could not select \(title)")
        try press(36)
    }
}

@MainActor
func inspectModelHub(_ action: String, root: URL, assets: URL) async throws -> Any {
    let window = try await HubWindow(root: root, assets: assets, welcome: action.hasPrefix("model-hub-welcome"))
    defer { window.finish() }
    switch action {
    case "model-hub-catalog": return try await window.catalog()
    case "model-hub-roles": return try await window.roles()
    case "model-hub-advisor": return try await window.advisor()
    case "model-hub-create": return try await window.custom(create: true)
    case "model-hub-remove": return try await window.custom(create: false)
    case "model-hub-chains": return try await window.chains()
    case "model-hub-restore": return try await window.restore()
    case "model-hub-save": return try await window.savePreset()
    case "model-hub-groups": return try await window.groups()
    case "model-hub-menu": return try await window.presetMenu()
    case "model-hub-maintain": return try await window.maintain()
    case "model-hub-delete": return try await window.deletePreset()
    case "model-hub-current": return try await window.deleteCurrent()
    case "model-hub-pending": return try await window.pending()
    case "model-hub-observer": return try await window.readOnly()
    case "model-hub-revoke": return try await window.revoke()
    case "model-hub-welcome", "model-hub-welcome-locked": return try await window.welcome(locked: action.hasSuffix("-locked"))
    default: throw InspectionFailure("unknown model hub test")
    }
}

private extension HubWindow {
    func catalog() async throws -> Any {
        let model = try await load()
        try check(model.editable && model.page?.items.count == 5 && model.appliedModel == "k3.2-flash", "absent directory")
        try check(model.modelSections.first?.id == "recent" && model.selectedItem?.speed == nil, "invented measurements")
        let ink = try await raster("catalog", regions: [12...178, 221...715, 821...1103])
        try check(model.moreAvailable, "no additional detail affordance")
        try press(125)
        let moved = model.selected
        try check(moved != "kimi-code/k3.2-flash" && model.appliedModel == "k3.2-flash", "focus changed model")
        resize(604, 408)
        try await wait { model.narrow }
        try check(model.selected == moved, "resize reset the cursor")
        let narrow = try await raster("catalog640", regions: [22...564])
        try checkFocus(moved, held: "kimi-code/k3.2-flash · 当前会话", value: "当前会话")
        model.info = true
        guard let redraw else { throw InspectionFailure("missing content") }
        look.toggleTheme()
        host?.rootView = redraw()
        _ = try await raster("detail640", regions: [22...556])
        try check(model.moreAvailable && model.valid && model.selected == moved, "appearance reset cursor or detail")
        try press(53)
        try check(!model.info && model.selected == moved, "detail did not return to the cursor")
        try press(48)
        try press(125)
        try await wait { !model.filtering }
        guard let provider = model.scope.provider else { throw InspectionFailure("missing provider scope") }
        try check(!model.choices.isEmpty && model.choices.allSatisfy { $0.provider == provider }, "provider escaped scope")
        try press(48)
        model.chooseScope(.all)
        model.ability = .text
        model.keepVisibleSelection()
        try check(model.choices.map(\.id) == ["gpt-4"], "unknown vision was treated as text")
        model.ability = .all
        model.kind = "image"
        model.browse()
        try await wait { !model.filtering }
        try check(model.choices.isEmpty && model.selectedItem == nil, "input image conflated with image generation")
        model.clearFilters()
        try press(3, "f", .command)
        model.search("nano")
        try await Task.sleep(for: .milliseconds(190))
        model.search("k3.1-pro")
        try await wait { !model.filtering }
        try check(model.choices.map(\.id) == ["k3.1-pro"], "late query replaced the new one")
        try press(53)
        try press(15, "r", .option)
        try check(model.scope == .roles && model.row == .role("default"), "role shortcut failed")
        try press(124, "", .option)
        try check(model.section == .chat && !model.rows.contains(.role("image")), "role filter")
        try press(124, "", .option)
        try check(model.section == .kind && model.rows.contains(.role("image")), "kind roles missing")
        try press(53)
        try check(closed == 1 && refreshed == 0, "browse wrote settings")
        return ["items": model.page?.items.count ?? 0, "recent": model.page?.recent ?? 0, "ink": ink, "narrow": narrow]
    }
}

private extension HubWindow {
    func roles() async throws -> Any {
        let model = try await load()
        try select("k3.1-pro", in: model)
        try press(36)
        guard case .assign = model.strip else { throw InspectionFailure("no assignment strip") }
        let labels = model.stripChoices.map(\.title)
        try check(labels.contains("默认") && labels.contains("评判") && !labels.contains("图像生成"), "wrong role eligibility")
        let assignment = model.stripChoices[model.cursor].hint
        try press(124)
        _ = try await raster("assign", regions: [22...764])
        try checkFocus(model.stripChoices[model.cursor].hint, held: assignment, value: "已选用")
        try pick("默认", in: model)
        let level = model.stripChoices[model.cursor].hint
        try press(124)
        _ = try await raster("effort", regions: [22...764])
        try checkFocus(model.stripChoices[model.cursor].hint, held: level, value: "已选用")
        try pick("高", in: model)
        try check(model.draft.role("default")?.effort == "high", "effort not staged")
        try press(53)
        guard case .confirm(.discard) = model.strip else { throw InspectionFailure("no discard confirmation") }
        try press(36)
        try check(closed == 1 && refreshed == 0, "discard reached the server")
        let next = try await load(roles: true)
        try check(next.appliedModel == "k3.2-flash" && next.draft.role("default")?.effort == "low",
                  "discarded role persisted")
        try press(0, "n")
        try await enter("3bad", in: next)
        try press(36)
        try check(next.message != nil && next.target == nil, "accepted invalid name")
        try await enter("default", in: next)
        try press(36)
        try check(next.message == "此角色已存在", "allowed a duplicate role")
        try await enter("reviewer", in: next)
        try press(36)
        try await wait { !next.filtering }
        try check(next.target == .assign("reviewer") && next.choices.count == 5, "custom role was not resolved")
        try select("k3.1-pro", in: next)
        try press(36)
        try pick("最高", in: next)
        try check(next.row == .role("reviewer") && next.draft.role("reviewer")?.effort == "max", "lost role after assignment")
        try press(0, "c")
        let joined = next.draft.rotation
        try check(joined.last == "reviewer", "not in rotation")
        try press(0, "]")
        try check(next.draft.rotation == joined, "rotation moved past last")
        try press(0, "c")
        try check(!next.draft.rotation.contains("reviewer"), "rotation removal ignored")
        try press(0, "c")
        for _ in joined { try press(0, "[") }
        try check(next.draft.rotation.first == "reviewer", "rotation moved past first")
        try press(0, "t")
        try pick("继承", in: next)
        try check(next.draft.role("reviewer")?.effort == nil, "inherit stored a literal")
        try press(0, "t")
        try pick("高", in: next)
        _ = try await raster("roles", regions: [20...176, 227...716, 826...1101])
        try await apply(next)
        return next.draft.rotation
    }
}

private extension HubWindow {
    func advisor() async throws -> Any {
        let model = try await load(roles: true)
        try move(to: .role("advisor"), in: model)
        try await wait { model.advisor != nil }
        try check(model.draft.role("advisor")?.selector == "kimi-code/k3.1-pro" &&
            model.advisor?.configured == .flag(true) && model.advisor?.effective == nil &&
            model.advisorDetail.contains("单独计量"), "missing policy or metering notice")
        _ = try await raster("advisor", regions: [215...720, 831...1096])
        try button("查看策略设置", activate: true)
        try await wait { self.destination == .settings }
        return ["status": model.advisorStatus, "changes": refreshed] as [String: Any]
    }

    func pending() async throws -> Any {
        let model = try await load(roles: true)
        try press(0, "n")
        try await enter("reviewer", in: model)
        try press(36)
        try await wait { !model.filtering }
        try select("k3.2-flash", in: model)
        try press(36)
        try pick("低", in: model)
        try press(0, "c")
        let order = model.draft.rotation
        try press(0, "p")
        try await wait { !model.previewBusy }
        guard case .confirm(.use) = model.strip else { throw InspectionFailure("unconfirmed group change") }
        try press(36)
        try check(model.draft.rotation == order && model.draft.role("reviewer")?.automatic == true,
                  "shared position lost when dropping the role assignment")
        try move(to: .role("reviewer"), in: model)
        for _ in order { try press(0, "[") }
        try await apply(model)
        return model.draft.roles.filter(\.custom).map(\.id)
    }

    func custom(create: Bool) async throws -> Any {
        let model = try await load(roles: true)
        let id = "reviewer"
        let owner = ModelCenter.Owner(.role, id)
        if create {
            try press(0, "n")
            try await enter(id, in: model)
            try press(36)
            model.search("k3.2")
            try await wait { !model.filtering }
            try check(model.choices.map(\.id) == ["k3.2-flash"], "early search dropped role eligibility")
            model.search("")
            try await wait { !model.filtering }
            try check(model.choices.count == 5, "clear did not restore the role catalog")
            try select("k3.2-flash", in: model)
            try press(36)
            try pick("低", in: model)
            try press(0, "c")
            try press(0, "f")
            try await wait { !model.filtering }
            try press(36)
        }
        try move(to: .role(id), in: model)
        try check(model.draft.role(id)?.custom == true && model.draft.role("default")?.custom == false,
                  "incorrect custom role provenance")
        try press(0, "x")
        guard case .confirm(.removeRole) = model.strip else { throw InspectionFailure("missing dependency warning") }
        try press(53)
        try check(model.draft.rotation.contains(id) && model.draft.targets(owner).count == 1 && refreshed == 0,
                  "cancel removed role dependencies")
        if !create {
            try press(0, "x")
            try press(36)
            try check(model.draft.role(id) == nil && model.draft.targets(owner).isEmpty &&
                !model.draft.rotation.contains(id), "role removal retained shared settings")
        }
        try await apply(model)
        return model.draft.roles.filter(\.custom).map(\.id)
    }

    func chains() async throws -> Any {
        let role = ModelCenter.Owner(.role, "default")
        let model = try await load(roles: true)
        try check(model.draft.policy == true, "operator fallback grant missing")
        try press(0, "f")
        try check(model.target == .backup(role, nil) && model.choices.map(\.id) == ["k3.1-pro"],
                  "F did not filter to the permitted edge")
        try press(36)
        try check(model.row == .backup(role, 0) && model.draft.targets(role) == [.init("k3.1-pro")],
                  "unset effort was not inherited")
        try press(0, "f")
        try press(36)
        try check(model.stripChoices.first?.title == "继承" && model.stripChoices.first?.disabled == true &&
                  !model.stripChoices.contains { $0.title == "自动" }, "duplicate or auto backup accepted")
        try pick("低", in: model)
        try press(0, "]")
        try check(model.row == .backup(role, 1), "moved past end")
        try press(0, "[")
        try press(0, "[")
        try check(model.row == .backup(role, 0) && model.draft.targets(role).map(\.effort) == ["low", nil],
                  "wrong chain order or moved past start")
        try press(0, "x")
        try check(model.draft.targets(role) == [.init("k3.1-pro")], "removed more than one backup")
        try press(0, "t")
        try pick("高", in: model)
        let origin = ModelCenter.Owner(.model, "gpt-5.4-mini")
        try move(to: .newChain, in: model)
        try press(36)
        try check(model.target == .protect, "new chain skipped source selection")
        try select(origin.id, in: model)
        try press(36)
        try pick("为 openai/gpt-5.4-mini 设置备用", in: model)
        try check(Set(model.choices.map(\.id)) == ["gpt-4", "gpt-4.1-nano"], "crossed provider")
        try select("gpt-4", in: model)
        try press(36)
        try press(0, "f")
        try select("gpt-4", in: model)
        try press(36)
        try check(model.message != nil && model.draft.targets(origin) == [.init("gpt-4")],
                  "duplicate backup changed the chain")
        try select("gpt-4.1-nano", in: model)
        try check(model.message == nil && model.draft.targets(origin) == [.init("gpt-4")],
                  "a valid backup still shows the previous candidate's error")
        try press(36)
        try press(0, "[")
        try move(to: .chain(origin), in: model)
        try press(0, "x")
        guard case .confirm(.removeChain) = model.strip else { throw InspectionFailure("missing whole-chain confirmation") }
        try press(53)
        try check(model.draft.targets(origin).map(\.model) == ["gpt-4.1-nano", "gpt-4"], "cancel deleted a chain")
        model.setPolicy(false)
        _ = try await raster("chain", regions: [208...721, 823...1102])
        try await apply(model)
        return model.draft.targets(origin).map(\.model)
    }

    func restore() async throws -> Any {
        let model = try await load(roles: true)
        let origin = ModelCenter.Owner(.model, "gpt-5.4-mini"), wildcard = ModelCenter.Owner(.provider, "openai")
        try check(model.draft.policy == false && model.canAdd(origin), "disabled fallback locked out re-enabling")
        model.setPolicy(true)
        try move(to: .newChain, in: model)
        try press(36)
        try select(origin.id, in: model)
        try press(36)
        try pick("为 openai/* 设置备用", in: model)
        try select("gpt-4", in: model)
        try press(36)
        try move(to: .chain(origin), in: model)
        try press(0, "x")
        try press(36)
        try check(model.draft.targets(origin).isEmpty && model.draft.targets(wildcard) == [.init("gpt-4")],
                  "whole-chain deletion leaked into the wildcard")
        try await apply(model)
        return model.draft.targets(wildcard).map(\.model)
    }
}
private extension HubWindow {
    func savePreset() async throws -> Any {
        let model = try await load(roles: true)
        try press(0, "p")
        try check(model.message?.contains("还没有预设") == true, "no empty preset message")
        try press(0, "s")
        model.name = "bad name"
        try press(36)
        try check(!model.draft.dirty && model.message != nil, "accepted invalid preset name")
        model.name = "Office"
        try press(36)
        try check(model.draft.group == "Office" && refreshed == 0 && closed == 0, "center applied before confirmation")
        try await apply(model)
        return model.draft.names
    }

    func groups() async throws -> Any {
        let model = try await load(roles: true)
        try press(0, "p")
        try await wait { !model.previewBusy }
        try check(model.draft.group == "Alpha" && model.draft.role("default")?.effort == "high", "forward preset")
        try press(0, "p", .shift)
        try await wait { !model.previewBusy }
        try check(model.draft.group == "Team" && model.draft.role("default")?.effort == "max", "backward preset")
        try press(0, "t")
        try pick("低", in: model)
        try press(0, "p")
        guard case .confirm(.use) = model.strip else { throw InspectionFailure("unsaved role edits lost") }
        try press(53)
        try check(model.draft.role("default")?.effort == "low", "cancelling discarded the old group")
        model.present(.groups)
        _ = try await raster("groups", regions: [20...174, 220...700, 822...1100])
        try pick("Alpha", in: model)
        try press(36)
        try check(model.draft.group == "Alpha" && model.draft.role("default")?.effort == "high", "switch incomplete")
        try await apply(model)
        return model.draft.names
    }

    func presetMenu() async throws -> Any {
        let model = try await load(action: "list")
        try await wait { !model.previewBusy }
        try check(model.previewName == "Alpha" && !model.draft.personal.contains("Team"), "wrong workspace protection")
        try press(125)
        try await wait { !model.previewBusy }
        _ = try await raster("preview", regions: [12...361, 437...788])
        try checkFocus("Team", held: "Alpha", value: "当前预设")
        model.search("Team")
        try await wait { !model.previewBusy }
        guard let detail = model.previewed else { throw InspectionFailure("missing preset detail") }
        try check(detail.id == "Team" && detail.roles.first { $0.id == "default" }?.effort == "max", "wrong differences")
        _ = try await raster("presets", regions: [12...361, 437...788])
        try button("切换")
        model.removePreset("Team")
        try check(model.strip == nil && !model.draft.dirty, "read-only preset became deletable")
        resize(616, 284)
        try await wait { model.narrow }
        _ = try await raster("switch616", regions: [16...276, 481...604])
        try button("检查角色差异", activate: true)
        _ = try await raster("differences", regions: [18...597])
        try check(model.info, "missing narrow detail")
        try button("预设列表")
        try press(53)
        try check(!model.info && model.previewName == "Team", "preview lost focus")
        _ = try await raster("switchBack616", regions: [16...276, 481...604])
        try button("切换", activate: true)
        try await wait { self.closed > 0 || model.stale }
        try check(refreshed == 1 && closed == 1 && !model.stale, "quick switch failed")
        return ["preset": detail.id]
    }

    func maintain() async throws -> Any {
        let menu = try await load(action: "save", name: "Team")
        try press(36)
        try check(menu.nameProblem(save: true) != nil && !menu.draft.dirty, "overwrote a workspace preset")
        try await enter(personalName, in: menu)
        _ = try await raster("save", regions: [10...412, 619...797])
        try button("保存预设")
        resize(616, 284)
        _ = try await raster("save616", regions: [10...333, 461...605])
        try button("保存预设", activate: true)
        try await wait { self.closed == 1 || menu.stale }
        try check(!menu.stale && refreshed == 1, "save did not complete")
        let update = try await load(action: "save", name: personalName)
        try press(36)
        guard case .confirm(.replace) = update.strip else { throw InspectionFailure("missing overwrite guard") }
        _ = try await raster("replace", regions: [26...790])
        try button("确认覆盖")
        resize(616, 284)
        _ = try await raster("replace616", regions: [22...592])
        try button("确认覆盖")
        try press(53)
        try check(!update.draft.dirty && refreshed == 1, "cancelled overwrite was applied")
        try press(36)
        try press(36)
        try await wait { self.closed == 2 || update.stale }
        try check(!update.stale && refreshed == 2, "confirmed overwrite failed")
        return update.draft.names
    }

    func deleteCurrent() async throws -> Any {
        let model = try await load(roles: true)
        let personal = model.draft.names
        let name = "Personal"
        try check(model.draft.group == name && model.appliedModel == "k3.1-pro" &&
            model.draft.role("default")?.effort == "high", "wrong starting preset")
        model.removePreset(name)
        try await wait { !model.previewBusy }
        try press(53)
        try check(model.draft.group == name && !model.draft.dirty && refreshed == 0, "cancel removed current preset")
        model.removePreset(name)
        try await wait { !model.previewBusy }
        try press(36)
        try check(model.draft.group == nil && model.draft.role("default")?.selector == "kimi-code/k3.2-flash" &&
            model.draft.role("default")?.effort == "low", "deleted preset survived in role preview")
        try check(model.appliedModel == "k3.1-pro" && model.draft.dirty && refreshed == 0, "premature switch")
        try await apply(model)
        return personal
    }

    func deletePreset() async throws -> Any {
        let menu = try await load(action: "clear")
        try await wait { !menu.previewBusy }
        try check(menu.previewName.isEmpty && menu.previewed?.roles.first { $0.id == "default" }?.effort == "low",
                  "clear did not preview configuration")
        try press(36)
        try await wait { self.closed == 1 || menu.stale }
        try check(refreshed == 1 && !menu.stale, "exit failed")
        let deleting = try await load(action: "delete", name: personalName)
        try await wait { !deleting.previewBusy }
        try press(36)
        guard case .confirm(.delete) = deleting.strip else { throw InspectionFailure("delete skipped confirmation") }
        _ = try await raster("delete", regions: [22...781])
        try button("删除")
        resize(616, 284)
        _ = try await raster("delete616", regions: [22...595])
        try button("删除")
        try press(53)
        try check(deleting.draft.names.contains(personalName) && refreshed == 1, "cancel deleted a preset")
        try press(36)
        try press(36)
        try await wait { self.closed == 2 || deleting.stale }
        try check(!deleting.stale && refreshed == 2, "confirmed deletion failed")
        return deleting.draft.names
    }
}

private extension HubWindow {
    func welcome(locked: Bool) async throws -> Any {
        let center = try await load(roles: true)
        try check(session.selection == nil && claims == 0 && center.page?.writable == !locked, "incorrect welcome grant")
        try check(center.editable == !locked, "project read-only was bypassed without a conversation")
        try press(0, "n")
        try check((center.strip == nil) == locked && !center.draft.dirty && claims == 0, "welcome editor bypassed grant")
        if !locked { try press(53) }
        try press(53)
        try check(closed == 1 && claims == 0 && session.selection == nil, "browsing claimed a conversation")
        let menu = try await load(action: "switch", name: "Team")
        try await wait { !menu.previewBusy }
        try check(menu.editable == !locked && menu.previewed?.id == "Team" && claims == 0, "welcome preset permission")
        try press(36)
        if locked {
            try check(!menu.saving && !menu.draft.dirty && claims == 0 && session.selection == nil && refreshed == 0,
                      "read-only preset requested a lease")
        } else {
            try await wait { self.closed == 2 || menu.stale }
            try check(!menu.stale && claims == 1 && refreshed == 1 && session.selection == "hub", "welcome apply failed")
        }
        return ["claims": claims, "changed": refreshed == 1] as [String: Any]
    }

    func readOnly() async throws -> Any {
        let model = try await load(roles: true)
        try check(!model.editable && model.page?.writable == false, "observer accepted edits")
        for letter in ["n", "f", "s", "t", "p", "x", "c"] { try press(0, letter) }
        model.setPolicy(true)
        try check(model.strip == nil && !model.draft.dirty && model.target == nil, "read-only draft opened")
        try press(15, "r", .option)
        try press(125)
        try press(36)
        try check(model.selectedItem != nil && model.strip == nil, "read-only browser was blocked or opened an editor")
        let presets = try await load(action: "switch")
        try await wait { !presets.previewBusy }
        try press(36)
        try check(!presets.editable && !presets.draft.dirty && refreshed == 0, "observer changed a preset")
        return presets.draft.names
    }

    func revoke() async throws -> Any {
        let model = try await load(roles: true)
        try press(0, "f")
        try press(36)
        try check(model.draft.dirty && model.draft.policy == true, "no pending edit")
        try Data().write(to: root.appendingPathComponent("model-grant-request"))
        try await wait { FileManager.default.fileExists(atPath: self.root.appendingPathComponent("model-grant-revoked").path) }
        try press(36, "\r", .command)
        try await wait { model.stale || self.closed > 0 }
        try check(model.stale && refreshed == 0 && closed == 0, "revoked change accepted")
        model.reload()
        try await wait { !model.loading }
        try check(!model.stale && !model.draft.dirty && model.draft.policy == nil &&
                  model.page?.items.map(\.id) == ["k3.2-flash"], "stale items survived reload")
        model.setPolicy(true)
        try press(0, "f")
        try check(!model.draft.dirty && model.target == nil, "re-enabled unauthorized fallback")
        try press(15, "r", .option)
        model.search("k3.2")
        try await Task.sleep(for: .milliseconds(185))
        try await session.select("other")
        try check(!model.valid && !model.editable, "old model panel still owned the selection")
        _ = keys?(key(36, "\r", .command))
        try check(refreshed == 0 && closed == 0, "switched conversation accepted old edits")
        return model.page?.items.map(\.id) ?? []
    }
}
