import AppKit
import SwiftUI
import OmpClient

struct InspectionFailure: Error, CustomStringConvertible {
    let description: String
    init(_ text: String, line: Int = #line) { description = "line \(line): \(text)" }
}

@MainActor
func check(_ condition: Bool, _ text: String, line: Int = #line) throws {
    if !condition { throw InspectionFailure(text, line: line) }
}

@MainActor
func key(_ code: UInt16, _ text: String, _ modifiers: NSEvent.ModifierFlags = [], repeated: Bool = false) -> NSEvent {
    NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: modifiers, timestamp: 0, windowNumber: 0,
                     context: nil, characters: text, charactersIgnoringModifiers: text, isARepeat: repeated, keyCode: code)!
}

@MainActor
func checkComposerBar(_ editor: Composer, main: Bool) throws {
    let bar = editor.bar.rootView
    let choose: (() -> Void)? = bar.choose, steer: (() -> Void)? = bar.steer
    let usage: UsageState? = bar.usage
    try check(!bar.model.isEmpty && (choose != nil) == main, "misleading model action")
    try check((usage != nil) == main && (!main || usage?.onContext != nil), "wrong context entry")
    try check((steer != nil) == (main && editor.interruptible), "wrong queue entry")
    let label = "添加附件或插入示例提问"
    try check(bar.examples.accessibilityLabel() == label && bar.examples.toolTip == label, "incorrect plus label")
}

@main @MainActor
struct ShellChecks {
    static func main() async {
        NSApplication.shared.setActivationPolicy(.prohibited)
        let args = CommandLine.arguments
        let root = URL(fileURLWithPath: args[1], isDirectory: true)
        let assets = URL(fileURLWithPath: args[3], isDirectory: true)
        do {
            let result: Any
            switch args[2] {
            case let action where action.hasPrefix("appearance-"):
                result = try await AppearanceTests.run(action, directory: assets)
            case let action where action.hasPrefix("provider-panel-") || action.hasPrefix("billing-panel-"):
                result = try await providerPanel(action, root: root, assets: assets)
            case let action where action.hasPrefix("runtime-settings-"): result = try await runtimeSettingsCase(root, assets, action)
            case let action where action.hasPrefix("model-hub-"):
                result = try await inspectModelHub(action, root: root, assets: assets)
            case "paired": result = try await pairedWindow(root, assets)
            case "session-cold": result = try await sessionCold(root, assets)
            case "session-transfer", "session-locked", "session-resume":
                result = try await runSessionOwner(args[2], root, assets)
            case "session-control": result = try await sessionControl(root, assets)
            case let project where project.hasPrefix("journey-project-"):
                result = try await projectJourney(project, root: root, assets: assets)
            case "project-panels", "project-quick", "project-choice", "project-vision", "project-reply", "project-usage", "project-usage-details":
                result = try await projectWindow(args[2], root: root, assets: assets)
            case let action where action.hasPrefix("input-"):
                result = try await journey(action, root: root, assets: assets)
            case "mentions", "private-picker", "private-picker-reopen", "baseline-browse", "baseline-chat", "baseline-reopen",
                 "prediction", "queue-window", "queue-reopen", "aside-live", "aside-note", "aside-branch", "text-files", "raw-chips", "side-chips", "photo", "dialogue", "archive", "archive-append", "stream", "feedback", "drain", "request-stop":
                result = try await journey(args[2], root: root, assets: assets)
            default:
                result = try await inspect(args[2], root: root, assets: assets)
            }
            let data = try JSONSerialization.data(withJSONObject: result, options: .sortedKeys)
            FileHandle.standardOutput.write(data)
        } catch {
            FileHandle.standardError.write(Data("检查失败 \(args[2]) \(error)\n".utf8))
            exit(1)
        }
    }

    // AppKit installs the real insertion indicator only in a key window.
    final class FocusedWindow: NSWindow { override var isKeyWindow: Bool { true } }

    static func inspect(_ action: String, root: URL, assets: URL) async throws -> Any {
        let defaults = DesktopDefaults(root: root)
        let theme = try DesktopAppearance(directory: assets, defaults: defaults)
        let path = root.appendingPathComponent(action == "size" ? "workspace" : String(repeating: "项目与目录", count: 23))
        let body = Workspace(theme, workspace: path, branch: String(repeating: "修复/分支", count: 24))
        let rect = NSRect(x: 0, y: 0, width: 1100, height: 680)
        let style: NSWindow.StyleMask = [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView]
        let window: NSWindow = ["btw-command", "badges", "project-shell"].contains(action)
            ? FocusedWindow(contentRect: rect, styleMask: style, backing: .buffered, defer: false)
            : AppWindow(contentRect: rect, styleMask: style, backing: .buffered, defer: false)
        window.contentView = body
        body.layoutSubtreeIfNeeded()
        if action.hasPrefix("inspect-input-") { return try await inputChecks(body, String(action.dropFirst(14))) }
        switch action {
        case "queue-ui", "queue-retry": return try await queueChecks(body, action)
        case "predictions":
            let session = DesktopSession()
            try await session.connect(root: root)
            defer { session.disconnect() }
            body.completions.bind(session)
            return try await completionChecks(body, action)
        case "commands", "list-actions", "references", "completion-placement", "completion-theme", "btw-command":
            return try await completionChecks(body, action)
        case "badges": return try await badgeChecks(body, root: root)
        case "paste", "protect", "media": return try await attachmentChecks(body, action)
        case "usage", "stall": return try await usageChecks(body, action)
        case "lighting": return try await lighting(body)
        case "rails": return try await materials(body)
        case "drawer": return try await appearanceDrawer(body)
        case "personal": return try localLaunch(root, body)
        case "session-owner": return try inspectSessionOwner(body)
        case "session-reading": return try await inspectSessionReading(body)
        case "project-shell": return try await inspectProjectShell(body, root: root)
        case "project-reading": return try await inspectProjectReading(body, root: root)
        case "project-preview": return try await inspectProjectPreview(body, root: root)
        case "project-picker": return try inspectProjectPicker(body, root: root)
        case "guidance": return try guidance(body)
        case "size": return try await size(body)
        case "error": return try errors(body)
        case "drafts": return try drafts(body)
        case "composition": return try composition(body)
        case "editing": return try editing(body)
        case "recall": return try recall(body)
        case "editor-size": return try editorSize(body)
        case "clipboard": return try clipboard(body)
        case "aside-ui": return try inspectAside(body)
        case "reader-files": return try await inspectSelectedFiles(body, root: root)
        case "disclosure": return try inspectDisclosure(theme)
        case "scroll": return try await inspectScrolling(theme)
        case "code-cards", "table-cells", "rich-spacing", "bubble-copy": return try inspectCards(action, theme)
        case "markdown", "diagrams", "thumbnails", "categories": return try inspectRich(action, theme)
        case "artwork", "equations", "local-vector": return try inspectRich(action, theme)
        case "history-window", "reader-search", "reader-links", "reader-preview", "drawer-switch":
            return try await inspectReading(action, body)
        case "tool-guard": return try inspectToolGuard(body)
        case "tool-scope": return try inspectToolScope(body)
        case "tool-progress": return try await inspectToolProgress(body, root: root)
        case "guard": return try approval(body)
        case "review": return try review(body)
        case "panels": return try await panels(body)
        case "stage": return try await stage(body)
        case "run-states": return try runStates(body)
        default: throw InspectionFailure("unknown window check")
        }
    }

    static func runStates(_ view: Workspace) throws -> [String] {
        let states: [RunState] = [.queued, .preparing, .running, .waiting, .cancelling, .completed,
                                  .failed, .cancelled, .uncertain, .resolved]
        var result: [String] = []
        for state in states {
            let mark = RunStatusMark(state: state, palette: view.look.palette, motion: false)
            let host = NSHostingView(rootView: mark)
            host.frame = NSRect(x: 0, y: 0, width: RunStatusMark.slotWidth, height: RunStatusMark.slotWidth)
            host.layoutSubtreeIfNeeded()
            guard let pixels = host.bitmapImageRepForCachingDisplay(in: host.bounds) else {
                throw InspectionFailure("missing status bitmap \(state.rawValue)")
            }
            host.cacheDisplay(in: host.bounds, to: pixels)
            var ink = 0
            for x in 0..<pixels.pixelsWide {
                for y in 0..<pixels.pixelsHigh where (pixels.colorAt(x: x, y: y)?.alphaComponent ?? 0) > 0.2 { ink += 1 }
            }
            let quiet = state == .completed || state == .resolved
            try check((ink > 8) != quiet, "missing or noisy status mark \(state.rawValue): \(ink)")
            result.append("\(state.rawValue):\(state.statusSymbol ?? (state == .running ? "dots" : "blank"))")
        }
        try check(RunStatusMark.slotWidth == 16, "status slot changes row geometry")
        view.sidebar.setFocused(true)
        try check(view.sidebar.host.rootView.motion == view.look.animatesControls, "focused status motion did not resume")
        view.sidebar.setFocused(false)
        try check(!view.sidebar.host.rootView.motion, "background status motion did not pause")
        return result
    }

    static func state(_ configured: Bool = true) throws -> WorkspaceState {
        var report: [String: Any] = ["configured": configured, "running": false, "active": 0, "stopping": false]
        if configured { report["model"] = "loopback" }
        let data = try JSONSerialization.data(withJSONObject: report)
        let info = try JSONDecoder().decode(ServiceInfo.self, from: data)
        return WorkspaceState(connected: true, service: info, canSend: configured)
    }

    static func resize(_ view: Workspace, _ w: Int, _ h: Int) {
        view.window?.setContentSize(.init(width: w, height: h))
        view.setFrameSize(.init(width: w, height: h))
        view.layoutSubtreeIfNeeded()
    }

    static func guidance(_ view: Workspace) throws -> [String] {
        var submissions = 0
        view.editor.onSubmit = { _ in submissions += 1 }
        try check(view.card.isHidden, "reported missing configuration before connection")
        view.update(try state(false))
        try check(view.editor.bar.rootView.model == "未配置模型", "missing model label")
        view.editor.replace("还没发的问题")
        var labels: [String] = []
        for _ in 0..<3 {
            guard let button = view.card.buttons.first else { throw InspectionFailure("missing setup action") }
            labels.append(button.title)
            button.performClick(nil)
            view.editor.send.performClick(nil)
        }
        view.look.toggleTheme()
        view.look.restoreScene()
        try check(view.look.hasScenery && view.look.isDark, "appearance blocked")
        try check(view.card.state == .setup(false) && !view.editor.send.isEnabled, "lost dismissed state")
        try check(submissions == 0 && view.editor.input.string == "还没发的问题", "modified draft")
        view.update(try state())
        try check(view.card.isHidden && view.editor.send.isEnabled, "no response to readiness")
        try check(view.editor.bar.rootView.model == "loopback", "connected model label")
        return labels
    }

    // Offscreen SwiftUI has no AX children. Sample the actual hosting view and
    // exercise the bound commands here. Physical clicks are covered by L3.5.
    static func checkHeading(_ view: Workspace, expanded: Bool) throws {
        let host = view.heading
        host.layoutSubtreeIfNeeded()
        guard !host.isHiddenOrHasHiddenAncestor, host.rootView.expanded == expanded,
              let image = host.bitmapImageRepForCachingDisplay(in: host.bounds)
        else { throw InspectionFailure("missing or stale heading") }
        host.cacheDisplay(in: host.bounds, to: image)
        let scale = CGFloat(image.pixelsWide) / host.bounds.width
        let inkColor = view.look.palette.ink.rgba
        func ink(_ range: Range<Int>, icon: Bool = false) -> Int {
            var count = 0
            for x in range {
                for y in 4..<32 {
                    let u = Int(CGFloat(x) * scale), v = Int(CGFloat(y) * scale)
                    guard let color = image.colorAt(x: u, y: v), color.alphaComponent > 0.85 else { continue }
                    let diff = color.rgba - inkColor
                    if !icon || (diff * diff).sum() < 0.18 { count += 1 }
                }
            }
            return count
        }
        let width = Int(host.bounds.width)
        try check((expanded ? width >= 158 : (120...130).contains(width)), "button spacing \(width)")
        try check(ink(5..<25) > 50 && ink(32..<55) > 50 && ink(63..<83) > 50, "clipped wordmark")
        try check(ink((width - 25)..<(width - 7), icon: true) > 10, "missing sidebar toggle")
        if expanded { try check(ink((width - 57)..<(width - 39), icon: true) > 10, "missing window button") }
        for x in [6, 80, width - 16] + (expanded ? [width - 48] : []) {
            let point = host.convert(NSPoint(x: x, y: 17), to: view.superview)
            let hit = view.hitTest(point)
            try check(hit === host || hit?.isDescendant(of: host) == true, "heading hit at \(x) went to \(String(describing: hit))")
        }
    }

    /// Bounds of visible text in local points, relative to the requested crop.
    static func inkBounds(_ host: NSView, in area: NSRect) throws -> NSRect {
        guard let pixels = host.bitmapImageRepForCachingDisplay(in: area) else {
            throw InspectionFailure("no text image")
        }
        host.cacheDisplay(in: area, to: pixels)
        var ink = NSRect.null
        let step = area.width / CGFloat(pixels.pixelsWide)
        for y in 0..<pixels.pixelsHigh {
            for x in 0..<pixels.pixelsWide where (pixels.colorAt(x: x, y: y)?.alphaComponent ?? 0) > 0.5 {
                ink = ink.union(NSRect(x: CGFloat(x) * step, y: CGFloat(y) * step, width: step, height: step))
            }
        }
        return ink
    }

    static func checkPath(_ view: Workspace) throws {
        guard let strip = view.scenery.pickerAnchor?.superview,
              let path = strip.subviews.compactMap({ $0 as? NSTextField }).first,
              !path.isHiddenOrHasHiddenAncestor, path.stringValue.contains("   /   ") else {
            throw InspectionFailure("missing workspace and conversation title")
        }
        let hosts = strip.subviews.compactMap { $0 as? GlassHost }.filter { !$0.isHidden }
        if view.look.usesGlass {
            try check(hosts.allSatisfy { (0.35...0.6).contains($0.rootView.role.opacity) && $0.alphaValue == 1 },
                      "header glass overpowers its title or dims the host")
        }
        try check(hosts.count == 2 && hosts.allSatisfy { $0.rootView.glass == view.look.usesGlass } &&
                  hosts.contains { $0.frame.contains(path.frame) && $0.frame.width <= path.intrinsicContentSize.width + 24 &&
                      $0.hitTest(path.frame.origin) == nil } &&
                  view.sidebar.host.rootView.glass == view.look.usesGlass, "header or sidebar ignored theme")
        if let selected = view.state.selected {
            try check(path.stringValue.hasSuffix("夜雨 \(selected)") && path.toolTip == path.stringValue &&
                      path.lineBreakMode == .byTruncatingMiddle, "long project hid the conversation title")
        }
        let label = path.attributedStringValue
        let project = label.attribute(.font, at: 0, effectiveRange: nil) as? NSFont
        let title = label.attribute(.font, at: label.length - 1, effectiveRange: nil) as? NSFont
        try check(project == title && title?.fontName == "TsangerJinKai02-W05" &&
                  title?.pointSize == 17, "workspace and title use different fonts")
        guard let capsule = hosts.first(where: { $0.frame.contains(path.frame) }) else {
            throw InspectionFailure("missing path capsule")
        }
        let fullWidth = ceil(label.size().width)
        let room = (hosts.first { $0 !== capsule }?.frame.minX ?? 0) - path.frame.minX - 18
        try check(abs(path.frame.midX - capsule.frame.midX) <= 0.5 &&
                  abs(path.frame.midY - capsule.frame.midY) <= 0.5 && path.alignment == .center &&
                  (room < fullWidth + 6 || path.frame.width >= fullWidth + 4),
                  "title is not centered or clips the last glyph \(path.frame), \(fullWidth)")
        if path.stringValue == "workspace   /   新建会话", room >= fullWidth + 6 {
            let ink = try inkBounds(path, in: path.bounds)
            try check(ink.width >= fullWidth - 6 && abs(ink.midX - path.bounds.midX) <= 2 &&
                      abs(ink.midY - path.bounds.midY) <= 2,
                      "short title clipped or off center \(ink), \(path.bounds)")
        }
        let box = path.convert(path.bounds, to: view)
        let header = view.heading.convert(view.heading.bounds, to: view)
        if view.bounds.width < 840 {
            try check(box.minX == 12 && box.minY > header.maxY, "narrow path needs a left-aligned second row \(box)")
        } else {
            let rail = view.sidebar.frame
            try check(box.minX >= header.maxX + 15 && box.minX >= rail.maxX && abs(box.midY - header.midY) <= 2,
                      "title collided with the moving rail or left the top row \(box)")
            if view.sidebar.isHidden || rail.minX == 0 {
                let expected = view.sidebar.isHidden ? header.maxX + 16 : rail.maxX + 18
                try check(abs(box.minX - expected) <= 1, "title x \(box.minX) vs leading \(expected) at \(view.bounds.width)")
            }
        }
        let controls = [view.heading as NSView] + strip.subviews.filter { $0 is NSButton }
        try check(controls.allSatisfy { !box.intersects($0.convert($0.bounds, to: view)) }
                  && strip.bounds.contains(path.frame) && box.height >= path.intrinsicContentSize.height,
                  "overlapping or clipped title \(box)")
        let below = view.transcript.isHidden ? view.cat : view.transcript as NSView
        try check(box.maxY < below.frame.minY, "title covered content")
    }

    static func size(_ view: Workspace) async throws -> [Int] {
        var homes = 0, windows = 0
        view.onNewWindow = { windows += 1 }
        view.onHome = { homes += 1 }
        view.update(try state(false))
        var widths = [Int]()
        for (w, h) in [(1280, 820), (900, 640), (640, 480)] {
            resize(view, w, h)
            for _ in 0..<2 {
                try checkPath(view)
                let floor = view.status
                try check(floor.frame == NSRect(x: 0, y: h - 30, width: w, height: 30), "status strip")
                try check((floor.layer?.backgroundColor?.alpha ?? 0) == 0 && floor.subviews.count == 2,
                          "status hides shared material or changed controls")
                guard let layers = floor.layer?.sublayers,
                      let tint = layers.compactMap({ $0 as? CAGradientLayer }).first(where: { $0.frame == floor.bounds }),
                      let colors = tint.colors as? [CGColor], colors.count > 1 else {
                    throw InspectionFailure("status has no separate translucent finish")
                }
                let opaque = !view.look.hasScenery && !view.look.isDark
                try check(colors.allSatisfy { opaque ? $0.alpha == 1 : $0.alpha < 0.6 } && colors.first != colors.last &&
                          layers.contains { $0.frame.width == floor.bounds.width && (0.5...1).contains($0.frame.height) } &&
                          layers.contains { $0.frame.width == 1 && $0.frame.height > 8 &&
                              $0.frame.minX > floor.model.frame.maxX && $0.frame.maxX < floor.memory.frame.minX },
                          "opaque footer or missing highlight / separator")
                try check(floor.model.frame.minX == 14 && floor.memory.frame.maxX < CGFloat(w), "strip alignment")
                try check(!view.cat.isHidden && view.cat.frame.height > 50 && view.cat.frame.maxY < view.editor.frame.minY,
                          "cat overlap \(view.cat.frame) / \(view.editor.frame)")
                try check(view.editor.frame.maxY <= view.card.frame.minY && view.card.frame.maxY <= floor.frame.minY,
                          "composer overlap")
                try check(view.sidebar.frame.maxX == (w < 840 ? 0 : 252), "automatic sidebar at \(w): \(view.sidebar.frame)")
                view.toggleInspector()
                view.layoutSubtreeIfNeeded()
            }
            try check(view.handle(key(11, "b", .control)), "Ctrl+B")
            view.layoutSubtreeIfNeeded()
            try check(view.sidebar.frame.maxX == (w < 840 ? 252 : 0), "sidebar toggle")
            if w >= 840 { try checkPath(view) }
            try checkHeading(view, expanded: w < 840)
            view.heading.rootView.toggleSidebar()
            view.layoutSubtreeIfNeeded()
            try check(view.sidebar.isHidden == (w < 840), "toggle action")
            try checkHeading(view, expanded: w >= 840)
            view.heading.rootView.home()
            if w >= 840 { view.heading.rootView.newWindow() }
            widths.append(Int(view.status.bounds.width))
            if w == 1280 { view.look.toggleTheme() } else { view.look.restoreScene() }
        }
        try check(homes == 3 && windows == 2, "heading actions")
        var chat = try state()
        chat.selected = "A"
        chat.rights = .edit
        chat.canSend = false
        view.update(chat)
        view.list([], titles: ["A": "夜雨 A"])
        // A scenery change alters the font without a resize or a new service sample.
        view.look.select("wulin")
        resize(view, 1160, 760)
        try check(view.transcript.frame.width == view.editor.frame.width &&
                  view.transcript.frame.minX == view.editor.frame.minX, "transcript and editor columns are not aligned")
        let transcript = view.transcript
        for count in [1, 9, 0] {
            let lines: [TranscriptLine] = count == 0 ? [] : [
                .init(id: "stream", role: "assistant", text: String(repeating: "同一列内追加新行\n", count: count), thinking: nil)
            ]
            transcript.render(lines, conversation: "A", streamingID: "stream")
            transcript.layoutSubtreeIfNeeded()
            let expected = count == 0 ? NSRect.zero : view.scenery.convert(transcript.readingRect, from: transcript)
            try check(view.scenery.readingRect == expected, "stale reading mask after \(count) lines")
        }
        let bar = view.status
        for scene: String? in ["wulin", "lujia", nil, "wulin"] {
            view.look.select(scene)
            view.layoutSubtreeIfNeeded()
            for item in [bar.model, bar.memory] {
                guard let text = item.subviews.compactMap({ $0 as? NSTextField }).first else {
                    throw InspectionFailure("missing status label")
                }
                try check(text.font?.fontName == "TsangerJinKai02-W04", "status face")
                try check(item.frame.width == item.idealWidth && text.bounds.width >= text.intrinsicContentSize.width,
                          "status truncated after scenery change: \(item.frame.width) vs \(item.idealWidth)")
            }
            try check(bar.model.frame.maxX < bar.memory.frame.minX && bar.memory.frame.maxX <= bar.bounds.width,
                      "status labels collided")
        }
        for scene: String? in [nil, "lujia", "wulin"] {
            view.look.select(scene)
            for width in [1440, 1160, 840, 839, 640] {
                resize(view, width, 800)
                for _ in 0..<2 {
                    try checkPath(view)
                    view.toggleInspector()
                    view.layoutSubtreeIfNeeded()
                }
                if width >= 840 {
                    view.toggleSidebar()
                    view.layoutSubtreeIfNeeded()
                    for full in [false, true, false] {
                        view.setFullScreen(full)
                        view.layoutSubtreeIfNeeded()
                        try checkPath(view)
                    }
                    view.toggleSidebar()
                    view.layoutSubtreeIfNeeded()
                }
            }
        }
        resize(view, 640, 480)
        try checkPath(view)
        try await view.scenery.ready()
        view.scenery.toggleImmersive()
        try check(view.handle(key(49, " ")) && !view.look.motion && view.editor.isHiddenOrHasHiddenAncestor,
                  "could not pause immersive scenery")
        chat.approval = .approve(token: "immersive", description: "需要确认")
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        try check(!view.card.isHiddenOrHasHiddenAncestor && !view.card.covered && !view.look.motion,
                  "approval hidden by paused immersive scenery")
        try check(view.card.state == chat.approval && view.card.buttons.first?.isEnabled == false,
                  "resumed without approval guard")
        return widths
    }

    static func errors(_ view: Workspace) throws -> [String] {
        view.update(try state())
        resize(view, 640, 480)
        view.error.present(String(repeating: "需要处理的错误", count: 120))
        view.layoutSubtreeIfNeeded()
        let input = view.editor
        let panels = { input.subviews.compactMap { $0 as? Panel }.filter { !$0.isHidden } }
        try check(panels().count == 1 && panels().first?.frame == input.bounds, "missing single workspace shell")
        for scenery in [false, true] {
            if scenery { view.look.restoreScene() }
            view.layoutSubtreeIfNeeded()
            let sources = panels().flatMap(\.subviews).compactMap { $0 as? GlassHost }.filter { !$0.isHidden }
            try check(sources.count == (view.look.usesGlass ? 1 : 0) &&
                      sources.allSatisfy { $0.rootView.glass } && input.bar.rootView.glass == view.look.usesGlass,
                      "welcome glass stacked, opaque or absent")
            guard let layout = input.input.layoutManager, let scroll = input.input.enclosingScrollView,
                  let editor = scroll.superview else { throw InspectionFailure("editor absent") }
            let project = input.workspace.subviews.compactMap { $0 as? NSTextField }.first
            try check(project?.font == view.look.font(.bodyStrong), "workspace in welcome tray has the wrong font")
            let placeholder = editor.subviews.compactMap { $0 as? NSTextField }.first
            try check(placeholder.map { abs($0.frame.midY - scroll.frame.midY) <= 0.5 &&
                          abs($0.frame.height - $0.intrinsicContentSize.height) <= 1 } == true,
                      "prompt and input line are not vertically centered")
            let rims = input.subviews.compactMap { $0 as? GlassRimView }
            try check(!(editor is Panel) && (editor.layer?.shadowOpacity ?? 0) == 0 &&
                      !editor.subviews.contains { $0 is Wash || $0 is GlassHost } &&
                      rims.count == 1 && rims[0].frame == input.bounds && rims[0].outer,
                      "a second outline surrounds the draft within the welcome surface")
            let edge: CGFloat = scenery ? 3 : 5
            try check(editor.frame.minX == edge && editor.frame.maxX == input.bounds.maxX - edge &&
                      editor.frame.maxY == input.bounds.maxY - edge && editor.frame.minY > input.branch.frame.maxY,
                      "welcome tray flush against editor: \(editor.frame) in \(input.bounds)")
            let bar = input.bar
            let send = input.send.convert(input.send.bounds, to: bar)
            let plus = bar.rootView.examples.convert(bar.rootView.examples.bounds, to: bar)
            try check(scroll.contentSize.height >= 27 && !bar.isHiddenOrHasHiddenAncestor &&
                      input.send.isDescendant(of: bar) && bar.rootView.examples.isDescendant(of: bar) &&
                      bar.bounds.contains(send) && bar.bounds.contains(plus) && send.width >= 32 &&
                      abs(send.midY - bar.bounds.midY) <= 1 && abs(send.midY - plus.midY) <= 1 &&
                      send.minX - plus.maxX >= 180 && bar.frame.minY > scroll.frame.maxY,
                      "single-line editor and controls out of alignment \(plus) \(send) \(bar.frame)")
            input.replace(String(repeating: "编辑框\n", count: 20))
            view.layoutSubtreeIfNeeded()
            let line = layout.lineFragmentRect(forGlyphAt: 0, effectiveRange: nil)
            try check(input.input.font?.fontName == "TsangerJinKai02-W04" &&
                      input.input.font?.pointSize == (scenery ? 15 : 14) && line.height == (scenery ? 23 : 22),
                      "draft font or line height \(String(describing: input.input.font)) \(line.height)")
            try check(scroll.contentSize.height >= 100 && scroll.contentSize.height <= min(256, floor(view.bounds.height * 0.26)),
                      "long draft covered the conversation")
            resize(view, 1100, 1200)
            try check((180...256).contains(scroll.contentSize.height), "long draft ignored tall viewport cap")
            input.replace("")
            resize(view, 640, 480)
        }
        try check(input.workspace.frame.maxX < input.branch.frame.minX &&
                  input.branch.frame.maxX <= input.bounds.maxX, "long labels")
        try check(!input.send.isEnabled && input.send.pointer == NSCursor.arrow, "disabled cursor")
        try checkHover(input.send) { input.replace("光标停在发送上") }
        try checkHover(input.bar.rootView.examples)
        try check(view.error.frame.minX == 16 && view.error.frame.maxX == 624 &&
                  view.error.frame.maxY < input.frame.minY, "banner margin")
        view.error.dismiss.performClick(nil)
        try check(view.error.isHidden, "dismiss")
        let button = input.bar.rootView.examples
        let label = "添加附件或插入示例提问"
        try check(button.accessibilityLabel() == label, "plus button omits attachments from accessibility")
        try check(button.toolTip == label, "plus button omits attachments on hover")
        guard button.isDescendant(of: input.bar),
              let menu = button.menu, menu.numberOfItems == 6 else { throw InspectionFailure("missing prompt menu") }
        let examples = ["检查深色模式下的文字对比度", "整理本周的项目更新", "给一张雨天的街巷照片取名"]
        try check(menu.items.prefix(3).map(\.title) == examples && menu.items[3].isSeparatorItem, "changed examples")
        let files = menu.items[4], microphone = menu.items[5]
        try check(files.isEnabled && files.target === input && files.action == #selector(Composer.chooseAttachments)
                  && files.title.contains("添加图片"), "missing file action")
        try check(!microphone.isEnabled && microphone.action == nil && microphone.title.contains("麦克风"), "microphone enabled")
        var sent = false
        input.onSubmit = { _ in sent = true }
        for (index, example) in examples.enumerated() {
            input.replace("甲乙丙")
            input.input.setSelectedRange(NSRange(location: 1, length: 1))
            menu.performActionForItem(at: index)
            let text = "甲" + example + "丙"
            try check(input.input.string == text && !sent, "example overwrote draft or auto-submitted")
        }
        input.replace("可以发送")
        try check(input.send.isEnabled && input.send.pointer == NSCursor.pointingHand, "enabled cursor")
        guard let original = panels().first,
              let glass = original.subviews.compactMap({ $0 as? GlassHost }).first,
              let wash = original.subviews.compactMap({ $0 as? Wash }).first,
              let window = input.window, window.makeFirstResponder(input.input) else {
            throw InspectionFailure("missing initial editor")
        }
        func stableSurface(_ radius: CGFloat) throws {
            view.layoutSubtreeIfNeeded()
            try check(panels().first === original && !original.isHidden && original.frame == input.bounds &&
                      glass.superview === original && wash.superview === original && !wash.isHidden &&
                      glass.isHidden != view.look.usesGlass && wash.gradient.cornerRadius == radius &&
                      (!view.look.usesGlass || (glass.rootView.radius == radius &&
                          wash.gradient.backgroundColor == nil && wash.gradient.colors?.count == 2)),
                      "restoring a session replaced the visible editor backing")
            try check(input.input.string == "可以发送" && window.firstResponder === input.input,
                      "surface switch reset the draft or insertion focus")
        }
        try stableSurface(26)
        var chat = try state()
        chat.selected = "聊天"
        chat.rights = .edit
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        try stableSurface(23)
        view.update(try state())
        try stableSurface(26)
        view.update(chat)
        try stableSurface(23)
        try check(panels().count == 1 && input.workspace.isHidden, "second layer in conversation")
        let sources = panels().flatMap(\.subviews).compactMap { $0 as? GlassHost }.filter { !$0.isHidden }
        try check(sources.count == (view.look.usesGlass ? 1 : 0), "chat lost single glass surface")
        if view.look.usesGlass {
            let wash = panels().first?.subviews.compactMap { $0 as? Wash }.first
            try check(sources.first?.rootView.glass == true && input.bar.rootView.glass &&
                      wash?.gradient.backgroundColor == nil, "editor obscures clear glass")
            let tones = (wash?.gradient.colors as? [CGColor])?.map(\.alpha) ?? []
            try check(tones.count == 2 && tones[0] > tones[1] && tones[1] > 0.15 && tones[0] <= 0.20,
                      "editor has a different wash from the other panels")
        }
        chat.rights = .observe
        view.update(chat)
        menu.performActionForItem(at: 1)
        try check(!button.isEnabled && input.input.string == "可以发送" && !sent, "read-only example insertion")
        return [String(input.workspace.value.prefix(5)), String(input.branch.value.prefix(5))]
    }

    static func drafts(_ view: Workspace) throws -> [String] {
        var one = Drafts(), two = Drafts()
        one[nil] = "欢迎"
        two[nil] = "第二窗"
        one["A"] = "旧稿"
        one["B"] = "旧问题"
        two["B"] = "独立 B"
        two["A"] = "独立 A"
        guard let a = one.begin("A"), let b = one.begin("B") else { throw InspectionFailure("missing intent") }
        one["A"] = "新稿"
        one["B"] = "新问题"
        one.settle(b, accepted: false)
        one.settle(a, accepted: true)
        one.settle(b, accepted: false)
        var state = try state()
        state.selected = "A"
        state.canSend = false
        view.editor.replace(one["A"])
        view.update(state)
        try check(!view.editor.input.isEditable && view.editor.input.string == "新稿", "lost read-only draft")
        var sent = 0
        view.editor.onSubmit = { _ in sent += 1 }
        state.rights = .edit
        state.canSend = true
        view.update(state)
        try check(view.editor.input.isEditable && sent == 0, "automatic takeover submit")
        return [one["A"], one["B"], one[nil], two[nil], two["B"], two["A"]]
    }

    static func checkPlaceholder(_ view: Workspace) throws {
        let editor = view.editor, input = editor.input
        let clipboard = NSPasteboard.withUniqueName()
        defer { clipboard.releaseGlobally() }
        try check(clipboard.setString("粘贴", forType: .string), "private pasteboard")
        for conversation in ["会话", nil] {
            var page = try state()
            page.selected = conversation
            page.rights = .edit
            view.update(page)
            let hint = conversation == nil ? "输入你的问题…" : "输入后续问题…"
            guard let label = editor.subviews.flatMap(\.subviews).compactMap({ $0 as? NSTextField })
                .first(where: { $0.stringValue == hint }) else { throw InspectionFailure("missing \(hint)") }
            try check(label.font?.fontName == "TsangerJinKai02-W04" && label.font == input.font,
                      "prompt and editor type differ")
            editor.replace("切换的草稿")
            try check(label.isHidden, "prompt covered existing draft")
            editor.replace("")
            try check(!label.isHiddenOrHasHiddenAncestor, "missing empty prompt")
            for marked in ["z", "zhong"] {
                input.setMarkedText(marked, selectedRange: NSRange(location: marked.count, length: 0),
                                    replacementRange: NSRange(location: NSNotFound, length: 0))
                try check(input.hasMarkedText() && input.string == marked, "missing marked input \(marked)")
                try check(label.isHidden, "marked text \(marked) overlapped \(hint)")
                try check(!editor.send.isEnabled, "marked text enabled send")
            }
            input.endComposition()
            try check(input.string.isEmpty && !label.isHidden, "prompt did not return on cancel")
            input.insertText("字", replacementRange: input.selectedRange())
            try check(input.string == "字" && label.isHidden, "prompt overlapped first character")
            input.deleteBackward(nil)
            try check(input.string.isEmpty && !label.isHidden, "prompt did not return on delete")
            try check(input.readSelection(from: clipboard, type: .string) && input.string == "粘贴" && label.isHidden,
                      "prompt overlapped pasted text")
        }
    }

    @available(macOS 14.0, *)
    static func checkCaret(_ look: DesktopAppearance) throws {
        let host = FocusedWindow(contentRect: NSRect(x: 0, y: 0, width: 480, height: 133),
                                 styleMask: .titled, backing: .buffered, defer: false)
        let editor = Composer(look, workspace: URL(fileURLWithPath: "/"), branch: "")
        host.contentView = editor
        editor.update(welcome: true, editable: true, ready: true, active: false, stopping: false,
                      chatOnly: false, model: nil, placeholder: "")
        editor.layoutSubtreeIfNeeded()
        let input = editor.input
        try check(host.makeFirstResponder(input) && !host.isVisible, "offscreen editor focus")
        guard let point = input.subviews.first(where: { $0 is NSTextInsertionIndicator }), let layer = point.layer else {
            throw InspectionFailure("missing AppKit insertion indicator")
        }
        func move() -> CABasicAnimation? { layer.animation(forKey: "catboy.caret") as? CABasicAnimation }
        func startX() throws -> CGFloat {
            guard let motion = move(), motion.keyPath == "transform.translation.x",
                  let from = motion.fromValue as? NSNumber, (motion.toValue as? NSNumber) == 0,
                  motion.duration > 0 && motion.duration < 0.15 else { throw InspectionFailure("missing caret travel") }
            return point.frame.minX + from.doubleValue
        }
        // Advance the actual presentation layer without racing a busy test runner.
        layer.speed = 0
        layer.timeOffset = 1
        CATransaction.flush()
        let origin = point.frame.minX
        input.keyDown(with: key(13, "w"))
        let target = point.frame.minX
        try check(input.string == "w" && input.selectedRange() == NSRange(location: 1, length: 0)
                  && target > origin + 6, "delayed text or caret geometry")
        if !look.animatesControls {
            try check(move() == nil, "caret moved with reduced motion")
            return
        }
        try check(abs(try startX() - origin) < 0.5, "insertion jumped")
        CATransaction.flush()
        layer.timeOffset += 0.02
        CATransaction.flush()
        guard let displayed = layer.presentation()?.frame.minX else { throw InspectionFailure("missing caret presentation") }
        try check(displayed > origin && displayed < target, "missing intermediate caret")
        input.keyDown(with: key(51, "\u{7f}"))
        try check(input.string.isEmpty && input.selectedRange().location == 0 && point.frame.minX == origin,
                  "delayed deletion")
        try check(abs(try startX() - displayed) < 0.5, "backspace did not reverse at displayed caret")
        input.insertText("W", replacementRange: input.selectedRange())
        try check(abs(try startX() - displayed) < 0.5, "typing did not resume at displayed caret")
        input.moveLeft(nil)
        try check(move() == nil, "arrow key inherited travel")
        input.insertText("W", replacementRange: input.selectedRange())
        input.insertNewline(nil)
        try check(move() == nil, "newline inherited travel")
        input.insertText("W", replacementRange: input.selectedRange())
        input.insertText("粘贴", replacementRange: input.selectedRange())
        try check(move() == nil, "paste inherited travel")
        editor.replace("W")
        editor.layoutSubtreeIfNeeded()
        input.deleteBackward(nil)
        try check(move() != nil, "missing backspace travel")
        input.deleteBackward(nil)
        try check(move() == nil, "empty backspace inherited travel")
        input.insertText("W", replacementRange: input.selectedRange())
        input.setSelectedRange(NSRange(location: 0, length: 1))
        try check(move() == nil, "selection inherited travel")
        input.insertText("W", replacementRange: input.selectedRange())
        try check(move() == nil, "replaced selection animated")
        input.insertText("W", replacementRange: input.selectedRange())
        input.setMarkedText("z", selectedRange: NSRange(location: 1, length: 0), replacementRange: input.selectedRange())
        try check(input.hasMarkedText() && move() == nil, "caret moved during composition")
        input.endComposition()
        input.insertText("W", replacementRange: input.selectedRange())
        try check(move() != nil, "missing travel after composition")
        look.toggleMotion()
        defer { if !look.motion { look.toggleMotion() } }
        editor.apply()
        try check(move() == nil, "motion not cancelled on pause")
        input.insertText("W", replacementRange: input.selectedRange())
        try check(point.superview === input && move() == nil, "disabled caret motion")
        look.toggleMotion()
        editor.apply()
        input.insertText("W", replacementRange: input.selectedRange())
        try check(move() != nil && host.makeFirstResponder(nil) && move() == nil, "caret kept moving after blur")
    }

    static func composition(_ view: Workspace) throws -> [String] {
        if #available(macOS 14.0, *) { try checkCaret(view.look) }
        view.update(try state())
        let editor = view.editor
        let input = editor.input
        var sent: [String] = []
        editor.onSubmit = { sent.append($0) }
        try check(view.window?.makeFirstResponder(input) == true, "text focus")
        try checkPlaceholder(view)
        let middle = NSRange(location: 1, length: 1)
        for cancel in [true, false] {
            editor.replace("甲乙丙")
            input.setSelectedRange(middle)
            for marked in ["z", "zhong"] {
                input.setMarkedText(marked, selectedRange: NSRange(location: marked.count, length: 0),
                                    replacementRange: NSRange(location: NSNotFound, length: 0))
            }
            try check(input.hasMarkedText() && input.string == "甲zhong丙", "composition did not replace selection")
            if cancel { input.endComposition() }
            else { input.insertText("中", replacementRange: input.markedRange()) }
            try check(input.string == (cancel ? "甲乙丙" : "甲中丙") && !input.hasMarkedText() && sent.isEmpty,
                      "composition over selected text: \(input.string)")
        }
        editor.replace("首行")
        view.layoutSubtreeIfNeeded()
        let before = editor.preferredHeight
        input.setMarkedText("pinyin", selectedRange: NSRange(location: 6, length: 0),
                            replacementRange: NSRange(location: NSNotFound, length: 0))
        try check(input.hasMarkedText(), "missing marked text")
        try check(!view.handle(key(53, "\u{1b}")) && !view.handle(key(36, "\r")) &&
                  !view.handle(key(11, "b", .control)), "composer intercepted marked shortcut")
        input.onSubmit?()
        editor.send.performClick(nil)
        try check(sent.isEmpty, "submitted marked text")
        input.endComposition()
        try check(!input.hasMarkedText() && input.string == "首行", "lost draft on cancel")
        input.keyDown(with: key(36, "\r", .shift))
        input.insertText("次行", replacementRange: input.selectedRange())
        view.layoutSubtreeIfNeeded()
        try check(sent.isEmpty && editor.preferredHeight > before, "newline did not grow")
        input.keyDown(with: key(36, "\r"))
        return sent
    }

    static func approval(_ view: Workspace) throws -> [String] {
        let start = ContinuousClock.now
        var actions = [Choice]()
        var values = [String]()
        let card = view.card
        card.onChoice = { actions.append($0) }
        let first = Card.approve(token: "a", description: "bash\nprintf '示例'")
        let second = Card.approve(token: "b", description: "bash\nprintf '重入'")
        card.update(first)
        let old = card.buttons[0]
        card.buttons[1].performClick(nil)
        try check(actions == [.respond(.deny, "a")], "denial delayed")
        card.update(nil)
        card.update(second)
        old.performClick(nil)
        for ms in [499, 500] {
            let allowed = Approval.guardElapsed(visibleSince: start, now: start.advanced(by: .milliseconds(ms)))
            card.update(second, canApprove: allowed)
            let button = card.buttons[0]
            values.append("\(ms) \(button.isEnabled)")
            let before = actions
            _ = card.key(key(36, "\r", .control, repeated: true))
            try check(actions == before, "held shortcut authorized a tool")
            _ = card.key(key(36, "\r"))
            _ = card.key(key(36, "\r", [.control, .shift]))
            _ = card.key(key(36, "\r", .command))
            if allowed { _ = card.key(key(53, "\u{1b}", repeated: true)) }
            try check(actions == before, "unexpected approval shortcut")
            try check(card.key(key(36, "\r", .control)), "shortcut fell through to editor")
            try check(actions.count == before.count + (allowed ? 1 : 0), "approval timing")
            button.performClick(nil)
            card.update(second, canApprove: allowed)
            button.performClick(nil)
        }
        try check(actions == [.respond(.deny, "a"), .respond(.once, "b")], "stale or duplicate approval")
        card.update(nil)
        card.update(.approve(token: "c", description: "需要重新计时"))
        try check(!card.buttons[0].isEnabled, "inherited approval")
        resize(view, 640, 480)
        var ready = try state()
        ready.selected = "C"
        ready.rights = .edit
        ready.approval = first
        ready.canApprove = true
        view.update(ready)
        view.toggleSidebar()
        view.layoutSubtreeIfNeeded()
        let before = actions
        _ = view.handle(key(36, "\r", .control))
        try check(actions == before && !card.buttons[0].isEnabled, "obscured approval still active")
        try check(view.handle(key(53, "\u{1b}")) && actions == before, "hidden rejection")
        view.layoutSubtreeIfNeeded()
        try check(view.sidebar.frame.maxX == 0 && !card.buttons[0].isEnabled, "resumed without guard")
        for appearance in [false, true] {
            view.toggleInspector(appearance: appearance)
            view.layoutSubtreeIfNeeded()
            try check(view.handle(key(53, "\u{1b}")) && actions == before, "drawer Escape refused a tool")
            view.layoutSubtreeIfNeeded()
            try check(view.sidebar.superview?.subviews.first(where: { $0 is Inspector })?.isHidden == true,
                      "drawer remained open")
        }
        return values
    }

    static func review(_ view: Workspace) throws -> [String] {
        resize(view, 640, 480)
        var state = try state()
        state.selected = "A"
        state.canSend = false
        state.rights = .locked
        view.update(state)
        view.layoutSubtreeIfNeeded()
        let card = view.card
        try check(card.state == .locked && !view.editor.input.isEditable && !view.editor.send.isEnabled,
                  "locked access")
        try check(card.frame.maxY <= view.transcript.frame.minY, "external lock must be a top banner")
        var actions = [Choice]()
        view.onChoice = { actions.append($0) }
        card.buttons[0].performClick(nil)
        state.rights = .observe
        view.update(state)
        card.buttons[0].performClick(nil)
        view.update(state)
        try check(card.state == .observer(true), "lost takeover confirmation")
        card.buttons[0].performClick(nil)
        state.rights = .edit
        let data = try JSONSerialization.data(withJSONObject: ["id": "r", "conversation": "A", "state": "uncertain", "seq": 1])
        state.active = try JSONDecoder().decode(Run.self, from: data)
        view.update(state)
        try check(!view.editor.input.isEditable && !view.editor.send.isEnabled, "uncertain access")
        card.buttons[0].performClick(nil)
        state.review = .review(id: "r", evidence: "核对原文", canRetry: true)
        view.update(state)
        let labels = card.buttons.map(\.title)
        for i in 0...2 { card.buttons[i].performClick(nil) }
        view.update(state)
        try check(card.state == .risk("r") && actions.count == 5, "missing repeat warning")
        let retry = card.buttons[0]
        view.toggleSidebar()
        view.layoutSubtreeIfNeeded()
        retry.performClick(nil)
        retry.perform?()
        try check(actions.count == 5 && !retry.isEnabled, "risk accepted behind overlay")
        view.dismissOverlay()
        view.layoutSubtreeIfNeeded()
        retry.performClick(nil)
        try check(actions == [.refreshLock, .takeover, .inspect("r"), .resolve(.confirm, "r", false),
                              .resolve(.abandon, "r", false), .resolve(.retry, "r", true)], "decision scope")
        state.connected = false
        view.update(state)
        try check(card.isHidden && !view.editor.send.isEnabled && view.editor.input.string.isEmpty, "disconnected")
        try check(view.editor.bar.rootView.model == "未连接", "disconnected model label")
        return labels
    }

    static func frame(_ view: Workspace, _ message: String, when reached: () -> Bool) async throws {
        let limit = ContinuousClock.now.advanced(by: .seconds(2))
        repeat {
            view.layoutSubtreeIfNeeded()
            if reached() { return }
            try await Task.sleep(for: .milliseconds(5))
        } while ContinuousClock.now < limit
        throw InspectionFailure(message)
    }

    static func panels(_ view: Workspace) async throws -> [Int] {
        var live = try state()
        live.focused = true
        view.update(live)
        resize(view, 1280, 807)
        let regular = view.heading.frame.minX
        guard let window = view.window, let zoom = window.standardWindowButton(.zoomButton) else {
            throw InspectionFailure("missing window controls")
        }
        try check(regular > zoom.convert(zoom.bounds, to: nil).maxX && regular < 85, "traffic lights overlap or excess gap")
        live.focused = false
        view.update(live)
        view.setFullScreen(true)
        try await frame(view, "full screen skipped intermediate frames") {
            (9..<regular).contains(view.heading.frame.minX)
        }
        live.focused = true
        view.update(live)
        try await frame(view, "full screen did not reach the left edge") { view.heading.frame.minX == 8 }
        try checkHeading(view, expanded: true)
        view.setFullScreen(false)
        try await frame(view, "return skipped intermediate frames") {
            (9..<regular).contains(view.heading.frame.minX)
        }
        let midExit = view.heading.frame.minX
        live.focused = false
        view.update(live)
        view.layoutSubtreeIfNeeded()
        try check(view.heading.frame.minX == midExit, "focus transition snapped title")
        live.focused = true
        view.update(live)
        try await frame(view, "return did not clear lights") { view.heading.frame.minX == regular }
        view.setFullScreen(true)
        try await frame(view, "missed second full-screen entry") { view.heading.frame.minX == 8 }
        view.changingSpace = true
        view.setFullScreen(false)
        view.restoreWindowedTitle()
        view.layoutSubtreeIfNeeded()
        try check(view.heading.frame.minX == regular && !view.changingSpace, "stalled display link left title on lights")
        let left = view.sidebar
        guard let right = left.superview?.subviews.first(where: { $0 is Inspector }) else {
            throw InspectionFailure("missing inspector")
        }
        try check(view.handle(key(11, "b", .control)), "Ctrl+B")
        try await frame(view, "left panel skipped intermediate frames") {
            left.frame.maxX > 0 && left.frame.maxX < 252 && !left.isHidden
        }
        try checkPath(view)
        let pivot = left.frame.maxX
        try check(abs(view.editor.frame.midX - (1280 + pivot) / 2) <= 1, "composer left the moving center")
        view.toggleSidebar()
        view.layoutSubtreeIfNeeded()
        try check(abs(left.frame.maxX - pivot) <= 1, "reversal jumped")
        try await frame(view, "sidebar did not reopen") { left.frame.maxX == 252 && !left.isHidden }
        var edges = [Int(left.frame.maxX)]
        view.toggleInspector()
        try await frame(view, "right panel skipped intermediate frames") {
            right.frame.minX > 1028 && right.frame.minX < 1280 && !right.isHidden
        }
        try check(right.frame.width == 242 && abs(view.editor.frame.midX - (252 + right.frame.minX) / 2) <= 1,
                  "inspector shrank or overlapped editor")
        view.look.toggleMotion()
        view.layoutSubtreeIfNeeded()
        edges.append(Int(right.frame.minX))
        view.toggleSidebar()
        view.toggleInspector()
        view.layoutSubtreeIfNeeded()
        try check(left.isHidden && right.isHidden && view.editor.frame.midX == 640, "paused panels stayed visible")
        view.setFullScreen(true)
        view.layoutSubtreeIfNeeded()
        try check(view.heading.frame.minX == 8, "paused title did not settle")
        try checkPath(view)
        try checkHeading(view, expanded: false)
        view.setFullScreen(false)
        view.layoutSubtreeIfNeeded()
        try check(view.heading.frame.minX == regular, "paused title did not restore")
        let lights = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].compactMap { window.standardWindowButton($0) }
        // The title bar may detach before the desktop space transition completes.
        view.setFullScreen(true)
        view.layoutSubtreeIfNeeded()
        view.changingSpace = true
        for lamp in lights { lamp.isHidden = true }
        view.setFullScreen(false)
        view.layoutSubtreeIfNeeded()
        try check(view.heading.frame.minX == regular, "lost window clearance while leaving full screen")
        view.changingSpace = false
        for lamp in lights { lamp.isHidden = false }
        // Titlebar fades can temporarily set alpha to zero, without removing its controls.
        for lamp in lights { lamp.alphaValue = 0 }
        view.needsLayout = true
        view.layoutSubtreeIfNeeded()
        for lamp in lights { lamp.alphaValue = 1 }
        try check(view.heading.frame.minX == regular,
                  "title under traffic lights after fade: \(view.heading.frame.minX), expected \(regular)")
        for lamp in lights { lamp.isHidden = true }
        view.needsLayout = true
        view.layoutSubtreeIfNeeded()
        try check(view.heading.frame.minX <= 16, "phantom traffic-light gap with sidebar collapsed")
        for lamp in lights { lamp.isHidden = false }
        view.look.toggleMotion()
        resize(view, 640, 480)
        live.selected = "审批"
        live.rights = .edit
        live.approval = .approve(token: "pending", description: "需要确认")
        live.canApprove = true
        view.update(live)
        view.layoutSubtreeIfNeeded()
        let card = view.card
        try check(card.buttons[0].isEnabled, "approval did not start enabled")
        view.editor.replace("保留")
        try check(view.window?.makeFirstResponder(view.editor.input) == true, "editor focus")
        let selection = NSRange(location: 0, length: 1)
        view.editor.input.setSelectedRange(selection)
        view.toggleSidebar()
        try check(card.covered && !card.buttons[0].isEnabled, "opening overlay left approval enabled")
        try await frame(view, "overlay did not unfold") { left.frame.maxX == 252 }
        view.window?.sendEvent(key(51, "\u{7f}"))
        view.window?.sendEvent(key(36, "\r"))
        try check(view.window?.firstResponder !== view.editor.input && view.editor.input.string == "保留",
                  "overlay passed keys to editor")
        let target = card.buttons[0]
        let point = target.convert(NSPoint(x: target.bounds.midX, y: target.bounds.midY), to: view.superview)
        guard let shield = view.hitTest(point) as? NSButton, shield !== target else {
            throw InspectionFailure("click reached the covered approval")
        }
        shield.performClick(nil)
        try check(card.covered && !target.isEnabled, "approval resumed during dismissal")
        try await frame(view, "overlay or its shadow remained") { left.isHidden && !card.covered }
        try check(!target.isEnabled && view.hitTest(point) === target, "approval guard or hit testing was not restored")
        try check(view.window?.firstResponder === view.editor.input && view.editor.input.selectedRange() == selection,
                  "lost editor selection")
        view.window?.sendEvent(key(51, "\u{7f}"))
        try check(view.editor.input.string == "留", "editor did not receive Delete")
        edges.append(Int(left.frame.maxX))
        try await panelReflow(view)
        return edges
    }

    @MainActor private final class ReflowCounter: NSObject {
        var count = 0
        @objc func edited(_ notice: Notification) {
            if let storage = notice.object as? NSTextStorage, storage.editedMask.contains(.editedCharacters) {
                count += 1
            }
        }
    }

    private static func panelReflow(_ view: Workspace) async throws {
        var chat = try state()
        chat.selected = "阅读"
        chat.rights = .edit
        view.update(chat)
        resize(view, 960, 680)
        if view.sidebar.isHidden { view.toggleSidebar() }
        let transcript = view.transcript
        let lines = (0..<36).map { i in
            TranscriptLine(id: String(i), role: i.isMultiple(of: 2) ? "user" : "assistant",
                           text: String(repeating: "确认折展中保持 `代码` 与选区。", count: 4), thinking: nil)
        }
        transcript.render(lines, conversation: chat.selected, streamingID: nil)
        transcript.reveal("12")
        chat.focused = true
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        guard let pane = transcript.subviews.compactMap({ $0 as? NSScrollView }).first,
              let doc = pane.documentView as? TranscriptDocument, let storage = doc.textStorage,
              let row = doc.blocks.first(where: { $0.id == "12" }), let anchor = transcript.readingID
        else { throw InspectionFailure("missing panel transcript or reading anchor") }
        let selection = NSRange(location: row.range.location, length: 3)
        doc.setSelectedRange(selection)
        let observer = ReflowCounter()
        NotificationCenter.default.addObserver(observer, selector: #selector(ReflowCounter.edited),
                                               name: NSTextStorage.willProcessEditingNotification, object: storage)
        defer { NotificationCenter.default.removeObserver(observer) }
        for side in [false, true] {
            func toggle() { if side { view.toggleSidebar() } else { view.toggleInspector() } }
            let start = transcript.frame.width
            observer.count = 0
            toggle()
            try await frame(view, "missing middle column") {
                transcript.frame.width != start && (side ? !view.sidebar.isHidden : transcript.frame.width > 420)
            }
            try check(transcript.frame.width == view.editor.frame.width && pane.frame.width <= transcript.bounds.width &&
                      abs(view.editor.frame.midX - pane.convert(pane.bounds, to: view).midX) <= 1,
                      "reading column drifted from input")
            try await frame(view, "reading column did not settle") {
                (side ? view.sidebar.isHidden : transcript.frame.width == 420) && pane.frame.width == transcript.bounds.width
            }
            try check(observer.count <= 1, "panel slide rewrote fixed history \(observer.count) times")
            try check(doc.selectedRange() == selection && transcript.readingID == anchor, "reflow lost selection or anchor")
            observer.count = 0
            if !side {
                toggle()
                try await frame(view, "missed panel reversal") {
                    transcript.frame.width > 420 && transcript.frame.width < start
                }
                toggle()
                try await frame(view, "reversal missed the narrow column") { transcript.frame.width == 420 }
                try check(observer.count == 0, "reversal rebuilt an unchanged narrow column")
            }
            toggle()
            try await frame(view, "reading width not restored") {
                transcript.frame.width == start && pane.frame.width == start
            }
            try check(observer.count <= 1, "reverse slide rewrote fixed history \(observer.count) times")
            try check(doc.selectedRange() == selection && transcript.readingID == anchor, "return lost selection or anchor")
        }
        view.toggleSidebar()
        try await frame(view, "sidebar remained visible") { view.sidebar.isHidden }
        let drawer = view.reading.drawer
        drawer.present()
        try await frame(view, "reading drawer never docked") { drawer.alphaValue == 1 && !drawer.coversInput }
        let docked = pane.frame.width
        for opening in [true, false] {
            observer.count = 0
            view.toggleSidebar()
            try await frame(view, "missing intermediate drawer width") {
                view.sidebar.frame.maxX > 0 && view.sidebar.frame.maxX < 252
            }
            try check(pane.frame.width >= docked && drawer.coversInput && view.editor.covered,
                      "drawer over-compressed the transcript or left a covered editor active")
            try await frame(view, "drawer did not change modes with sidebar") {
                (opening ? view.sidebar.frame.maxX == 252 : view.sidebar.isHidden) &&
                    drawer.coversInput == opening && pane.frame.width == transcript.bounds.width
            }
            try check(observer.count <= 1, "drawer threshold rewrote fixed history \(observer.count) times")
            try check((opening ? pane.frame.width > docked : pane.frame.width == docked) &&
                      doc.selectedRange() == selection && transcript.readingID == anchor,
                      "drawer mode change lost column, selection or anchor")
        }
    }

    static func stage(_ view: Workspace) async throws -> [String] {
        var live = try state()
        view.look.select("wulin")
        try await view.scenery.ready()
        view.update(live)
        let editor = view.editor
        for (w, h, x, y, logo) in [(1280, 807, 393, 379, 270), (640, 480, 20, 212, 202)] {
            resize(view, w, h)
            try check(editor.frame == NSRect(x: x, y: y, width: w == 1280 ? 746 : 600, height: 133)
                      && Int(view.cat.frame.width) == logo,
                      "scenery spacing at \(w): \(view.cat.frame), \(editor.frame)")
            try check(view.cat.frame.midX == editor.frame.midX && editor.frame.maxY < view.status.frame.minY,
                      "logo and editor no longer aligned")
        }
        resize(view, 1280, 807)
        live.focused = true
        view.update(live)
        let single = editor.frame.height
        editor.replace("首行\n次行")
        view.layoutSubtreeIfNeeded()
        let target: CGFloat = 156
        try check(editor.preferredHeight == target && editor.frame.height == single, "missing multiline measurement")
        usleep(180_000)
        try await frame(view, "multiline editor jumped") {
            editor.frame.height > single && editor.frame.height < target
        }
        try await frame(view, "multiline editor did not settle") { editor.frame.height == target }
        let welcome = editor.frame
        let logo = view.cat.frame
        editor.replace("")
        try await frame(view, "draft did not shrink") { editor.frame.height == single }
        try check(editor.frame.origin == welcome.origin && view.cat.frame == logo && view.cat.alphaValue == 1,
                  "line growth shifted the welcome tray before send")
        editor.pasteText(String(repeating: "样例\n", count: 100))
        try await frame(view, "attachment shelf never appeared") { editor.frame.height > single }
        try check(!editor.attachments.items.isEmpty && editor.frame.origin == welcome.origin &&
                  view.cat.frame == logo && view.cat.alphaValue == 1, "attachment shifted the welcome tray")
        editor.attachments.items = []
        editor.replace("首行\n次行")
        try await frame(view, "welcome draft did not return") { editor.frame.height == target }
        var chat = live
        chat.selected = "A"
        chat.rights = .edit
        chat.waitingForReceipt = true
        view.update(chat)
        try check(view.transcript.alphaValue == 1, "first question hidden behind conversation fade")
        chat.waitingForReceipt = false
        view.update(chat)
        try await frame(view, "welcome switched without moving the editor") {
            editor.frame.maxY > welcome.maxY && editor.frame.maxY < view.status.frame.minY - 14
                && view.cat.alphaValue > 0 && view.cat.alphaValue < 1
        }
        view.update(live)
        try await frame(view, "welcome left stale content") {
            editor.frame == welcome && view.transcript.isHidden && !view.cat.isHidden && view.cat.alphaValue == 1
        }
        var results = [editor.input.string, view.cat.isHidden ? "会话" : "欢迎"]
        guard let chrome = editor.superview else { throw InspectionFailure("missing stage") }
        view.scenery.toggleImmersive()
        try await frame(view, "chrome did not fade away") { chrome.alphaValue > 0 && chrome.alphaValue < 1 }
        try check(view.card.covered && view.handle(key(53, "\u{1b}")), "Esc did not exit immersive mode")
        try await frame(view, "chrome did not return") { chrome.alphaValue == 1 && !view.card.covered }
        chat.focused = false
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        try check(!view.transcript.isHidden && view.transcript.alphaValue == 1
                  && editor.frame.maxY == 763, "inactive transition lingered")
        results.append(view.cat.isHidden ? "会话" : "欢迎")
        let transcript = view.transcript
        transcript.render([.init(id: "a", role: "user", text: "旧消息", thinking: nil)], conversation: "A", streamingID: nil)
        view.layoutSubtreeIfNeeded()
        guard let pane = transcript.subviews.first(where: { $0 is NSScrollView }) as? NSScrollView,
              let text = pane.documentView as? NSTextView, text.string.contains("旧消息")
        else { throw InspectionFailure("missing first conversation") }
        chat.focused = true
        chat.selected = "B"
        chat.loading = true
        view.update(chat)
        transcript.render([], conversation: "B", streamingID: nil)
        try await Task.sleep(for: .milliseconds(300))
        chat.loading = false
        view.update(chat)
        transcript.render([.init(id: "b", role: "user", text: "新消息", thinking: nil)], conversation: "B", streamingID: nil)
        try await frame(view, "conversation did not fade in") {
            transcript.alphaValue > 0.1 && transcript.alphaValue < 1
        }
        try check(text.string.contains("新消息") && !text.string.contains("旧消息"), "stale transcript")
        view.look.toggleMotion()
        try check(transcript.alphaValue == 1, "paused transition left muted text")
        view.look.toggleMotion()
        view.update(chat)
        try check(transcript.alphaValue == 1, "refresh repeated the fade")
        chat.selected = "C"
        view.update(chat)
        view.update(live)
        chat.selected = "D"
        chat.waitingForReceipt = true
        view.update(chat)
        try check(transcript.alphaValue == 1, "new question inherited the previous conversation fade")
        return results
    }
}

extension ShellChecks {
    static func materials(_ view: Workspace) async throws -> [String] {
        resize(view, 1280, 820)
        view.update(try state())
        view.toggleInspector()
        view.layoutSubtreeIfNeeded()
        let rails = view.sidebar.superview!.subviews.filter { $0 is Sidebar || $0 is Inspector }
        let panels = rails.flatMap(\.subviews).compactMap { $0 as? Panel }
        try check(rails.count == 2 && panels.count == 1 && panels[0].superview is Inspector, "duplicate or missing rail")
        for rail in rails {
            let box = rail.convert(rail.bounds, to: view)
            if rail === view.sidebar {
                try check(box.minX == 0 && box.maxY == view.status.frame.minY,
                          "detached conversation block: \(box)")
                continue
            }
            let inset = view.bounds.width - box.maxX
            try check(inset == 10 && box.minY >= 8 && view.status.frame.minY - box.maxY == 10,
                      "rail flush with window or status bar: \(box)")
        }
        var seen = [String]()
        for id in ["toussaint", "wulin", "lujia", nil] {
            view.look.select(id)
            for _ in 0..<2 {
                view.layoutSubtreeIfNeeded()
                let glass = id != nil && !view.look.reduceTransparency &&
                    !NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency &&
                    !NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
                try checkNavigation(view, glass: glass)
                for panel in panels {
                    guard let real = panel.subviews.compactMap({ $0 as? GlassHost }).first,
                          let layer = panel.subviews.last(where: { $0 !== real })?.layer else { throw InspectionFailure("lost backdrop or tint") }
                    try check(real.isHidden != glass, "transparency override")
                    if glass {
                        try check(real.rootView.role.opacity == 1, "drawer was dimmed like a small control")
                        try check(real.rootView.glass && real.rootView.radius == 20 && real.frame == panel.bounds,
                                  "wrong source or incomplete backdrop")
                        try await view.scenery.ready()
                        let picture = try Pixels.capture(view.scenery)
                        let area = view.scenery.convert(panel.bounds, from: panel).insetBy(dx: 28, dy: 54)
                        let drawer = picture.highlights(area, ink: view.look.palette.secondary, dark: view.look.isDark)
                        try check(drawer.contrast >= 4.5, "drawer contrast \(id ?? "plain") \(drawer)")
                    }
                    let w = Int(panel.bounds.width), h = Int(panel.bounds.height)
                    let bitmap = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                           space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
                    panel.displayIfNeeded()
                    try check(!layer.isHidden && layer.frame == panel.bounds, "tint does not cover rail")
                    layer.render(in: bitmap)
                    let bytes = bitmap.data!.assumingMemoryBound(to: UInt8.self)
                    func alpha(_ x: Int, _ y: Int) -> Int { Int(bytes[4 * (y * w + x) + 3]) }
                    let ends = [alpha(w/2, 32), alpha(w/2, h - 32)]
                    try check(layer.cornerRadius == 20 && layer.cornerCurve == .continuous &&
                              (panel.layer?.shadowOpacity ?? 0) > 0 && panel.layer?.shadowPath != nil,
                              "no continuous corners or lifted shadow")
                    if !NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast {
                        try check(layer.borderWidth == GlassStroke.none &&
                                  (!glass || layer.sublayers?.allSatisfy { $0.isHidden || $0.borderWidth == 0 } == true),
                                  "extra border over system glass")
                    }
                    try check([alpha(0, 0), alpha(0, h-1), alpha(w-1, 0), alpha(w-1, h-1)].allSatisfy { $0 == 0 },
                              "square corner leaks tint")
                    try check(alpha(w/2, h/2) > 32 && alpha(2, 2) == 0, "empty tint or insufficient rounding")
                    if glass {
                        try check(ends.min()! > 32 && ends.max()! < 230 && abs(ends[0] - ends[1]) > 6,
                                  "flat or opaque glass \(ends)")
                        try check(ends.max()! <= 52 && ends[0] != ends[1], "stacked tint on the drawer \(ends)")
                        let center = CGPoint(x: panel.bounds.midX, y: panel.bounds.midY)
                        try check(panel.layer?.shadowPath?.contains(center) == false, "drawer shadow fills the glass")
                    } else {
                        try check(ends == [255, 255], "solid panel leaked artwork")
                    }
                }
                view.look.toggleTransparency()
            }
            try await checkChrome(view)
            seen.append(view.look.sceneID ?? "plain")
        }
        view.list([], titles: [:])
        try check(view.window?.title == "catboy · 新建会话", "wrong app title")
        view.look.select("wulin")
        view.layoutSubtreeIfNeeded()
        try await checkChrome(view)
        resize(view, 640, 480)
        try checkNavigation(view, glass: view.look.usesGlass)
        view.toggleSidebar()
        view.layoutSubtreeIfNeeded()
        try checkNavigation(view, glass: view.look.usesGlass)
        try await checkChrome(view)
        return seen
    }

    static func checkNavigation(_ view: Workspace, glass: Bool) throws {
        let host = view.navigationGlass
        let frame = host.convert(host.bounds, to: view)
        let floor = view.status.frame.minY, edge = view.sidebar.frame.maxX
        let path = host.rootView.shape.path(in: frame)
        let tint = host.rootView.washColors.map(\.alphaComponent)
        try check(glass ? (tint.count == 2 && tint[0] <= 0.20 && tint[0] > tint[1] && tint[1] > 0.15)
                        : tint == [1, 1], "navigation wash hides scenery or leaks in solid mode")
        func covered(_ x: CGFloat, _ y: CGFloat) -> Bool { path.contains(.init(x: x, y: y)) }
        try check(!host.isHiddenOrHasHiddenAncestor && host.window === view.window &&
                  host.rootView.glass == glass && host.hitTest(CGPoint(x: 7, y: 50)) == nil,
                  "wrong navigation material or blocked input")
        try check(covered(1, floor + 1) && covered(view.bounds.maxX - 1, floor + 29) &&
                  !covered(view.bounds.midX, floor - 1), "footer gap or material across the chat")
        if view.sidebar.isHidden {
            try check(!covered(1, 25) && !covered(1, floor - 1), "collapsed glass remnant")
        } else {
            try check(covered(24, 18) && covered(24, 40) && covered(24, floor - 1) &&
                      covered(edge - 1, 120) && !covered(edge + 1, 120), "disconnected header or list")
            try check(!covered(edge - 1, 1) && covered(edge - 1, 20) &&
                      !covered(edge + 1, floor - 20) && covered(edge + 1, floor - 1), "square navigation corner")
        }
    }

    static func checkChrome(_ view: Workspace) async throws {
        let sidebar = view.sidebar, host = sidebar.host
        func findList(_ parent: NSView) -> NSScrollView? {
            for child in parent.subviews {
                if let list = child as? NSScrollView ?? findList(child) { return list }
            }
            return nil
        }
        func image() throws -> NSBitmapImageRep {
            host.layoutSubtreeIfNeeded()
            guard let pixels = host.bitmapImageRepForCachingDisplay(in: host.bounds)
            else { throw InspectionFailure("missing sidebar pixels") }
            host.cacheDisplay(in: host.bounds, to: pixels)
            return pixels
        }
        let empty = try image()
        guard !host.isHiddenOrHasHiddenAncestor, sidebar.subviews == [host], host.frame == sidebar.bounds,
              let list = findList(host), !list.isHiddenOrHasHiddenAncestor,
              let strip = view.scenery.pickerAnchor?.superview
        else { throw InspectionFailure("missing sidebar, conversation list or title bar") }
        let buttons = strip.subviews.compactMap { $0 as? NSButton }.filter { !$0.isHiddenOrHasHiddenAncestor }
        try check(buttons.allSatisfy { $0.image != nil && !$0.bounds.isEmpty }, "missing control icon or frame")
        let ordered = buttons.sorted { $0.frame.minX < $1.frame.minX }
        let top = ordered.map { $0.accessibilityLabel() ?? "" }
        try check(top == ["选择风景", "切换明暗主题"], "unexpected toolbar \(top)")
        try check(ordered.allSatisfy { strip.bounds.contains($0.frame) } &&
                  ordered[0].frame.maxX < ordered[1].frame.minX && ordered[0].frame.midY == ordered[1].frame.midY,
                  "toolbar controls clipped or overlapping")
        let area = list.convert(list.bounds, to: host)
        let gap = host.bounds.height - 44 - area.maxY
        try check((6...10).contains(gap), "list to settings gap \(gap)")
        let scale = CGFloat(empty.pixelsWide) / host.bounds.width
        func alpha(_ pixels: NSBitmapImageRep, _ x: Int, _ y: Int) -> CGFloat {
            pixels.colorAt(x: Int(CGFloat(x) * scale), y: Int(CGFloat(y) * scale))?.alphaComponent ?? 0
        }
        func ink(_ pixels: NSBitmapImageRep, _ xs: Range<Int>, _ y: Int) -> Bool {
            xs.contains { x in ((y - 6)...(y + 6)).contains { alpha(pixels, x, $0) > 0.9 } }
        }
        // Two 12 pt heading glyphs must end before the 14 pt session text would.
        let groupStart = Int(area.minY) - 28
        try check(!(groupStart..<Int(area.minY)).contains { y in
            (51..<61).contains { alpha(empty, $0, y) > 0.65 }
        }, "session heading still competes with row titles")
        let first = Int(area.minY) + 16
        try check(ink(empty, 45..<90, 28) && ink(empty, 45..<90, Int(host.bounds.height) - 27) &&
                  ink(empty, 20..<60, 77) && ink(empty, 20..<60, Int(area.minY) - 13) &&
                  ink(empty, 20..<75, first) && !ink(empty, 20..<150, Int(area.maxY) - 20),
                  "missing new, settings or empty state, or extra content in sidebar")
        try checkHeading(view, expanded: true)
        view.list([], titles: [:])
        try check(view.window?.title.hasPrefix("catboy · ") == true, "window brand")
        guard view.look.sceneID == "toussaint" else { return }
        for button in buttons { try checkHover(button) }
        guard view.window?.makeFirstResponder(host) == true,
              let focus = view.window?.firstResponder as? NSView, focus.isDescendant(of: sidebar) else {
            throw InspectionFailure("sidebar cannot take focus")
        }
        try check(!view.handle(key(49, " ")) && !view.handle(key(124, "\u{f703}")), "sidebar keys leaked to scenery")
        view.window?.makeFirstResponder(nil)

        // Inspect the settled selection without relying on animation duration or a visible window.
        let motion = view.look.motion
        if motion { view.look.toggleMotion() }
        let original = (sidebar.onSelect, sidebar.onTitle, sidebar.onSettings)
        defer {
            (sidebar.onSelect, sidebar.onTitle, sidebar.onSettings) = original
            sidebar.settingsSelected = false
            view.list([], titles: [:])
            host.layoutSubtreeIfNeeded()
            if motion { view.look.toggleMotion() }
        }
        let raw = (0..<80).map { i -> [String: Any] in
            ["id": "r\(i)", "conversation": "q\(i)", "seq": 80 - i, "state": i == 0 ? "waiting" : "running"]
        }
        let rows = try JSONDecoder().decode([Run].self, from: JSONSerialization.data(withJSONObject: raw))
        let names = ["q0": String(repeating: "很长的标题", count: 12), "q1": "第二个会话",
                     "q2": "你好", "q3": "你好"]
        var requests = [String]()
        sidebar.onTitle = { requests.append($0) }
        sidebar.onSelect = { sidebar.update(rows, current: $0, names: names) }
        sidebar.onSettings = { sidebar.settingsSelected = true }
        sidebar.isHidden = true
        sidebar.update(rows, current: "q0", names: names)
        host.layoutSubtreeIfNeeded()
        try check(requests.isEmpty, "read titles while collapsed")
        sidebar.isHidden = false
        let a = try image()
        try check(host.rootView.detail(for: "q2") == "q2" && host.rootView.detail(for: "q3") == "q3" &&
                  host.rootView.detail(for: "q1") == nil && host.rootView.detail(for: "q4") == nil,
                  "duplicate conversation names must be distinguishable without relabeling other rows")
        let before = requests
        host.rootView.select("q1")
        host.rootView.settings()
        let b = try image()
        try check(sidebar.host === host && findList(host) === list && host.rootView.settingsSelected &&
                  alpha(a, 18, first) > 0.05 && alpha(a, 18, first + 34) == 0 &&
                  alpha(b, 18, first) == 0 && alpha(b, 18, first + 34) > 0.05 &&
                  alpha(b, 18, Int(host.bounds.height) - 27) > 0.05 &&
                  ink(a, (Int(area.maxX) - 42)..<(Int(area.maxX) - 10), first),
                  "lost list, settings, active row or run state with long title")
        let missing = Set(rows.prefix(Int(ceil(area.height / 34))).map(\.conversation)).subtracting(names.keys)
        try check(Set(before) == missing && before.count == missing.count && before == requests,
                  "unexpected title requests \(before) -> \(requests)")
        guard let doc = list.documentView else { throw InspectionFailure("missing conversation scroll content") }
        // Let the selection task for the existing second row finish before scrolling by hand.
        try await Task.sleep(for: .milliseconds(30))
        doc.scrollToVisible(NSRect(x: 0, y: doc.bounds.maxY - 2, width: 10, height: 2))
        host.layoutSubtreeIfNeeded()
        try check(requests.contains("q79") && list.documentVisibleRect.minY > area.height,
                  "last conversation title never requested on scroll")

        // Selection arrives before the first accepted run of a new conversation.
        let fresh = try JSONDecoder().decode(Run.self, from: Data(
            #"{"id":"r80","conversation":"new","seq":81,"state":"running"}"#.utf8))
        sidebar.update(rows, current: fresh.conversation, names: names)
        host.layoutSubtreeIfNeeded()
        try await Task.sleep(for: .milliseconds(30))
        try check(list.documentVisibleRect.minY > area.height, "missing row reset scroll position")
        sidebar.update([fresh] + rows, current: fresh.conversation, names: names)
        try await frame(view, "new conversation stayed outside the visible list after receipt") {
            list.documentVisibleRect.minY <= 1 && requests.contains(fresh.conversation)
        }
    }

    static func checkHover(_ button: NSButton, enable: (() -> Void)? = nil) throws {
        guard let window = button.window, !button.isHiddenOrHasHiddenAncestor, !button.visibleRect.isEmpty,
              button.trackingAreas.contains(where: { $0.owner === button && $0.options.contains(.mouseEnteredAndExited) }) else {
            throw InspectionFailure("hover target is hidden or not tracking")
        }
        func pointer(_ type: NSEvent.EventType) throws {
            let center = NSPoint(x: button.bounds.midX, y: button.bounds.midY)
            guard let event = NSEvent.enterExitEvent(with: type, location: button.convert(center, to: nil),
                    modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil,
                    eventNumber: 1, trackingNumber: 0, userData: nil) else { throw InspectionFailure("missing pointer event") }
            if type == .mouseEntered { button.mouseEntered(with: event) } else { button.mouseExited(with: event) }
        }
        func pixels() throws -> [ArtVector] {
            guard let image = button.bitmapImageRepForCachingDisplay(in: button.bounds) else {
                throw InspectionFailure("missing hover surface")
            }
            button.cacheDisplay(in: button.bounds, to: image)
            var sample = [ArtVector]()
            for x in stride(from: 2, to: image.pixelsWide, by: 5) {
                for y in stride(from: 2, to: image.pixelsHigh, by: 5) {
                    if let pixel = image.colorAt(x: x, y: y) { sample.append(pixel.rgba) }
                }
            }
            return sample
        }
        // Typing can enable Send without a second pointer entry.
        var resumed: [ArtVector]?
        if let enable {
            let disabled = try pixels()
            try pointer(.mouseEntered)
            try check(!button.isEnabled && disabled == pixels(), "disabled control reacted to hover")
            enable()
            resumed = try pixels()
            try pointer(.mouseExited)
        }
        let before = try pixels()
        try pointer(.mouseEntered)
        let during = try pixels()
        if let resumed { try check(during == resumed, "stationary pointer lost hover on enable") }
        let changed = zip(before, during).filter { a, b in
            let d = a - b
            return (d * d).sum() > 0.001
        }.count
        try check(button.isEnabled && changed > 4,
                  "hover changed \(changed) samples for \(button.accessibilityLabel() ?? "button")")
        try pointer(.mouseExited)
        try check(try pixels() == before, "hover left a stale highlight")
    }

    static func appearanceDrawer(_ view: Workspace) async throws -> [String] {
        resize(view, 640, 480)
        view.look.select("wulin")
        view.update(try state())
        view.editor.replace("保留我的草稿")
        view.toggleSidebar()
        view.sidebar.host.rootView.settings()
        view.layoutSubtreeIfNeeded()
        guard let inspector = view.sidebar.superview?.subviews.compactMap({ $0 as? Inspector }).first,
              !inspector.isHidden else { throw InspectionFailure("settings did not open") }
        func descendants(_ parent: NSView) -> [NSView] {
            parent.subviews + parent.subviews.flatMap(descendants)
        }
        guard let scroll = descendants(inspector.host).compactMap({ $0 as? NSScrollView }).first,
              let document = scroll.documentView, document.frame.height > scroll.contentSize.height,
              !scroll.isHiddenOrHasHiddenAncestor, document.frame.width <= scroll.contentSize.width + 1 else {
            throw InspectionFailure("short appearance drawer must scroll to reach the interaction hint and controls")
        }
        var scenes = [view.look.sceneID ?? "plain"]
        func switches() -> [NSSwitch] {
            descendants(document).compactMap { $0 as? NSSwitch }.sorted {
                $0.convert($0.bounds, to: document).minY < $1.convert($1.bounds, to: document).minY
            }
        }
        let content = inspector.host.rootView
        let drawer = content.appearance
        guard let preview = descendants(document).compactMap({ $0 as? ScenicButton }).first,
              let picker = descendants(document).compactMap({ $0 as? NSSegmentedControl }).first,
              picker.selectedSegment == 1,
              content.showingAppearance, drawer.scene?.label == "庞镇夜雨",
              preview.scene?.label == "庞镇夜雨", preview.bounds.width > 140 else {
            throw InspectionFailure("missing postcard, theme or native switches")
        }
        preview.performClick(nil)
        view.layoutSubtreeIfNeeded()
        guard let bar = view.scenery.subviews.compactMap({ $0 as? ImmersiveControls }).first else {
            throw InspectionFailure("missing scenery controls")
        }
        try checkHover(bar.choice)
        try check(view.scenery.immersive && view.handle(key(53, "\u{1b}")) && !view.scenery.immersive, "preview or Esc")
        try await view.scenery.ready()
        drawer.clue()
        try check(view.look.clock.egg == 0 && !view.scenery.immersive && !preview.isHiddenOrHasHiddenAncestor,
                  "drawer scene action hid the workspace")
        for i in [0, 1] {
            picker.selectedSegment = i
            try check(picker.sendAction(picker.action, to: picker.target), "missing theme command")
            view.layoutSubtreeIfNeeded()
            try check(view.look.isDark == (i == 1) && preview.scene?.id == (i == 1 ? "wulin" : "toussaint"), "theme or preview mismatch")
        }
        let toggles = switches()
        let edges = toggles.map { $0.convert($0.bounds, to: document).maxX }
        try check(toggles.count == 3 && edges.allSatisfy { abs($0 - edges[0]) <= 1 },
                  "missing or misaligned switches")
        toggles[0].scrollToVisible(toggles[0].bounds)
        try check(view.window?.makeFirstResponder(inspector.host) == true && !view.handle(key(49, " "))
                  && !view.handle(key(124, "\u{f703}")), "SwiftUI drawer keys changed scenery")
        try check(view.window?.makeFirstResponder(toggles[0]) == true && view.window?.firstResponder === toggles[0],
                  "cannot focus a drawer switch")
        try check(!view.handle(key(49, " ")) && !view.handle(key(124, "\u{f703}")) && view.look.motion
                  && view.look.sceneID == "wulin", "drawer navigation changed scenery")
        guard view.window?.makeFirstResponder(view.heading) == true,
              let focus = view.window?.firstResponder as? NSView,
              focus === view.heading || focus.isDescendant(of: view.heading) else {
            throw InspectionFailure("no heading focus \(String(describing: view.window?.firstResponder))")
        }
        try check(!view.handle(key(49, " ")) && !view.handle(key(124, "\u{f703}")) && view.look.motion
                  && view.look.sceneID == "wulin", "heading navigation changed scenery")
        view.window?.makeFirstResponder(nil)
        try check(view.handle(key(49, " ")) && !view.look.motion && view.handle(key(49, " ")) && view.look.motion,
                  "lost scenery shortcuts outside controls")
        for (keyCode, digit, id) in [(20, "3", "lujia"), (19, "2", "wulin"), (20, "3", "lujia")] {
            try check(view.handle(key(UInt16(keyCode), digit)), "lost direct shortcut \(digit)")
            view.layoutSubtreeIfNeeded()
            let name = id == "lujia" ? "陆家村 · 夕照再会" : "庞镇夜雨"
            try check(view.look.sceneID == id && preview.scene?.id == id &&
                      inspector.host.rootView.appearance.scene?.label == name &&
                      preview.accessibilityValue() as? String == name, "stale drawer scene \(id)")
            try check(document.frame.width <= scroll.contentSize.width + 1 && picker.selectedSegment == 1,
                      "long title widened the drawer or changed mode")
            scenes.append(view.look.sceneID ?? "plain")
        }
        try await view.scenery.ready()
        try check(view.look.clock.egg >= ArtClock.inactive && !view.handle(key(21, "4")), "stale effect or extra key")
        inspector.host.rootView.appearance.clue()
        try check(view.look.clock.egg == 0 && view.look.currentScene?.spell == "湖面流金", "missing lake interaction")
        view.look.clock.reset()
        for time in [1.0, 1.15, 1.3] { view.cat.tap(at: time) }
        try check(view.look.clock.egg == 0 && view.editor.input.string == "保留我的草稿", "cat did not reveal the lake")
        view.look.clock.reset()
        try check(view.handle(key(14, "e")) && view.look.clock.egg == 0, "missing lake shortcut")
        for i in [0, 0, 1, 2] {
            let controls = switches()
            try check(controls.count == 3, "missing native switches")
            let toggle = controls[i]
            toggle.scrollToVisible(toggle.bounds)
            view.layoutSubtreeIfNeeded()
            let box = toggle.convert(toggle.bounds, to: view)
            try check(!toggle.isHiddenOrHasHiddenAncestor && view.bounds.contains(box)
                      && scroll.contentView.convert(scroll.contentView.bounds, to: view).insetBy(dx: -1, dy: -1).contains(box)
                      && !box.intersects(view.editor.frame), "toggle clipped or covered editor \(box)")
            let wasOn = toggle.state
            toggle.performClick(nil)
            view.layoutSubtreeIfNeeded()
            try check(wasOn != toggle.state, "switch did not change state \(i)")
            if i == 0 {
                scenes.append(view.look.sceneID ?? "plain")
                try check(view.look.sceneID == preview.scene?.id, "disabled scenery left a stale preview")
            }
        }
        try check(!view.look.motion && view.look.reduceTransparency, "motion / transparency did not take effect")
        preview.scrollToVisible(preview.bounds)
        view.layoutSubtreeIfNeeded()
        try checkHover(preview)
        view.toggleInspector()
        view.layoutSubtreeIfNeeded()
        try check(!inspector.host.rootView.showingAppearance && !inspector.isHidden &&
                  !descendants(inspector.host).contains(where: { $0 is NSSwitch || $0 is ScenicButton }), "drawer overlap")
        view.toggleInspector()
        view.layoutSubtreeIfNeeded()
        try check(view.editor.input.string == "保留我的草稿" && view.look.sceneID == "lujia",
                  "lost state on drawer changes")
        let input = view.editor.input
        try check(view.window?.makeFirstResponder(input) == true, "focus before overlay")
        view.toggleSidebar()
        view.layoutSubtreeIfNeeded()
        view.window?.sendEvent(key(51, "\u{7f}"))
        try check(view.window?.firstResponder !== input && input.string == "保留我的草稿", "hidden draft changed")
        view.dismissOverlay()
        view.layoutSubtreeIfNeeded()
        try check(view.window?.firstResponder === input, "focus after overlay")
        view.window?.makeFirstResponder(nil)
        return scenes
    }

    static func localLaunch(_ home: URL, _ view: Workspace) throws -> [String] {
        let old = try ServiceLaunch.local(home: home, project: nil)
        let profile = old.root.deletingLastPathComponent().appendingPathComponent("kimi", isDirectory: true)
        try FileManager.default.createDirectory(at: profile, withIntermediateDirectories: false,
                                                attributes: [.posixPermissions: 0o700])
        let personal = try ServiceLaunch.local(home: home, project: nil, profileName: profile.lastPathComponent)
        let external = try ServiceLaunch.local(home: home, project: old.workspace, profileName: profile.lastPathComponent)
        try check(personal.mode == .personal(nil) && personal.root.path == profile.path && personal.workspace != old.workspace, "new launch reused the old service")
        try check(old.mode == .browse && external.mode == .browse && external.root == old.root, "explicit workspace inherited personal provider")
        let loop = try ServiceLaunch(root: home, workspace: old.workspace, mode: .loopback(12345))
        try check(loop.mode == .loopback(12345) && loop.root == home && loop.root != personal.root, "loopback changed profile")
        var live = try state()
        let service = #"{"configured":true,"running":false,"stopping":false,"active":0,"model":"测试模型","chatOnly":true}"#
        live.service = try JSONDecoder().decode(ServiceInfo.self, from: Data(service.utf8))
        for (status, label) in [(live, "纯对话"), (try state(), "需确认")] {
            view.update(status)
            view.layoutSubtreeIfNeeded()
            let bar = view.editor.bar
            try check(!bar.isHiddenOrHasHiddenAncestor, "missing model bar")
            try check(bar.rootView.permission == label, "wrong capability, expected \(label)")
            try check(bar.rootView.model == status.service?.model, "service title replaced with \(bar.rootView.model)")
            if status.service?.chatOnly == true {
                let menu = view.completions.modelsMenu
                view.editor.input.insertText("保留草稿", replacementRange: NSRange(location: 0, length: 0))
                try check(menu.selected == nil && menu.options.isEmpty && !bar.rootView.canChoose,
                          "service title became a model identity")
                try check(view.editor.input.string == "保留草稿" && !view.editor.modelReady &&
                          !view.editor.send.isEnabled && !view.editor.attachments.vision,
                          "title alone enabled dispatch or images")
                view.editor.replace("")
            }
        }
        resize(view, 640, 480)
        view.toggleInspector()
        let title = String(repeating: "长模型名称-", count: 32)
        var longName = try state()
        longName.service = try JSONDecoder().decode(ServiceInfo.self, from: Data(service.replacingOccurrences(of: "测试模型", with: title).utf8))
        view.update(longName)
        view.layoutSubtreeIfNeeded()
        let bar = view.editor.bar
        let plus = bar.rootView.examples
        let send = view.editor.send
        let addBox = plus.convert(plus.bounds, to: bar)
        let sendBox = send.convert(send.bounds, to: bar)
        try check(bar.rootView.model == title && bar.bounds.contains(addBox) && bar.bounds.contains(sendBox) &&
                  sendBox.minX > addBox.maxX + 160 && !send.isEnabled && plus.isEnabled,
                  "long model pushed buttons off the narrow toolbar")
        let away = home.appendingPathComponent("away")
        try FileManager.default.moveItem(at: profile, to: away)
        try FileManager.default.createSymbolicLink(at: profile, withDestinationURL: away)
        do {
            _ = try ServiceLaunch.local(home: home, project: nil, profileName: profile.lastPathComponent)
            throw InspectionFailure("followed redirected model directory")
        } catch ClientError.unsafeProfile {}
        for name in [nil, "absent", "../away"] {
            do {
                _ = try ServiceLaunch.local(home: home, project: nil, selection: "unavailable", profileName: name)
                throw InspectionFailure("explicit model selection fell back to another profile")
            } catch ClientError.unsafeProfile {}
        }
        return [old.root.lastPathComponent, personal.root.lastPathComponent, personal.workspace.lastPathComponent]
    }
}

extension ShellChecks {
    static func daylight(_ view: Workspace) async throws {
        view.look.select("toussaint")
        view.update(try state())
        resize(view, 1440, 900)
        let scene = view.scenery
        try await scene.ready()
        let rail = scene.convert(view.sidebar.bounds, from: view.sidebar)
        let draft = scene.convert(view.editor.bounds, from: view.editor).insetBy(dx: 28, dy: 16)
        let names = rail.insetBy(dx: 32, dy: 142)
        let regions = [
            ("会话", names), ("输入", draft),
            ("底栏", scene.convert(view.status.bounds, from: view.status).insetBy(dx: 14, dy: 10)),
            ("新建", CGRect(x: rail.minX + 25, y: rail.minY + 20, width: 100, height: 18))
        ]
        let pane = try Pixels.capture(scene)
        scene.toggleImmersive()
        let raw = try Pixels.capture(scene)
        scene.toggleImmersive()
        for (name, region) in regions {
            try check(!region.isEmpty && scene.bounds.contains(region), "missing daylight sample \(name)")
            let sample = pane.highlights(region, ink: view.look.palette.secondary, dark: false)
            FileHandle.standardError.write(Data("陶森特 \(name) \(sample)\n".utf8))
            try check(sample.contrast >= 4.5, "daylight \(name) text contrast \(sample.contrast)")
            try check(sample.peak < 230, "daylight \(name) glare \(sample.peak)")
        }
        let color = pane.count(names) { i in abs(Int(pane.bytes[i]) - Int(pane.bytes[i+2])) > 16 }
        try check(color > 2000, "flat daylight wash")
        let outside = CGRect(x: draft.midX, y: draft.maxY + 52, width: 220, height: 190)
        try check(pane.difference(raw, outside, threshold: 2) == 0, "daylight escaped the glass")
        view.toggleSidebar()
        view.layoutSubtreeIfNeeded()
        try check(view.sidebar.isHidden && Pixels.capture(scene).difference(raw, names, threshold: 2) == 0,
                  "daylight remained after collapse")
        view.toggleSidebar()
        view.layoutSubtreeIfNeeded()
    }

    static func sunsetTray(_ view: Workspace, welcome: Bool) async throws {
        var model = try state()
        if !welcome { model.selected = "A"; model.rights = .edit }
        view.update(model)
        resize(view, welcome ? 1160 : 1440, welcome ? 760 : 900)
        let scene = view.scenery, editor = view.editor
        guard let rim = editor.subviews.compactMap({ $0 as? GlassRimView }).first,
              let surfaces = scene.surfaces else { throw InspectionFailure("missing sunlight surfaces") }
        try await scene.ready()
        try await rim.ready()
        let box = editor.convert(editor.bounds, to: scene)
        try check(surfaces.editor == box && rim.outer == welcome && rim.frame == editor.bounds &&
                  surfaces.rail == view.sidebar.frame.maxX, "unregistered sunset geometry")
        let warm = try Pixels.capture(rim)
        let leading = CGRect(x: 0, y: 0, width: 180, height: rim.bounds.height)
        let facing = warm.count(leading) { i in Int(warm.bytes[i+2]) - Int(warm.bytes[i]) > 7 }
        let text = CGRect(x: 26, y: 23, width: rim.bounds.width-52, height: rim.bounds.height-46)
        try check(facing > 90 && warm.count(text) { warm.bytes[$0+3] > 0 } == 0, "sunlight missing or over text")
        let background = try Pixels.capture(scene)
        let input = editor.input.convert(editor.input.bounds, to: scene).intersection(scene.bounds)
        try check(!input.isEmpty, "empty editor sample")
        try check(background.highlights(input, ink: view.look.palette.ink).contrast >= 4.5, "sunlit draft lost contrast")
    }

    // Sample Metal immediately before native glass and glyph compositing.
    static func lighting(_ view: Workspace) async throws -> [String] {
        let scene = view.scenery
        try await daylight(view)
        view.look.select("lujia")
        try await sunsetTray(view, welcome: true)
        try await sunsetTray(view, welcome: false)
        view.look.select("wulin")
        view.look.toggleMotion()
        var chat = try state()
        chat.selected = "A"
        chat.rights = .edit
        view.update(chat)
        resize(view, 1440, 900)
        let code = String(repeating: "    print(1) // 仅供取样\n", count: 10)
        let text = String(repeating: "灯下读书\n", count: 9) + "```swift\n" + code + "```"
        view.transcript.render([.init(id: "lighting", role: "assistant", text: text, thinking: nil)], conversation: "A", streamingID: nil)
        view.layoutSubtreeIfNeeded()
        try await scene.ready()
        func copyButton(_ root: NSView) -> NSButton? {
            if let button = root as? NSButton, button.toolTip == "复制代码" { return button }
            for child in root.subviews {
                if let button = copyButton(child) { return button }
            }
            return nil
        }
        guard let button = copyButton(view.transcript) else { throw InspectionFailure("missing code header") }
        let copy = button.convert(button.bounds, to: scene)
        let rail = view.sidebar.convert(view.sidebar.bounds, to: scene)
        let send = view.editor.send.convert(view.editor.send.bounds, to: scene)
        let editor = view.editor.convert(view.editor.bounds, to: scene)
        let regions = [
            ("新建会话", CGRect(x: rail.midX - 36, y: rail.minY + GlassMetrics.gutter + 6, width: 72, height: 25)),
            ("复制代码", copy.insetBy(dx: 2, dy: 1)),
            ("代码行尾", CGRect(x: copy.maxX - 64, y: copy.maxY, width: 64, height: 130)),
            ("发送", CGRect(x: send.maxX - 114, y: send.midY - 17, width: 114, height: 32))
        ]
        let reading = try Pixels.capture(scene)
        scene.toggleImmersive()
        let open = try Pixels.capture(scene)
        scene.toggleImmersive()
        var samples = [(String, Int, Int, Double)]()
        for (name, region) in regions {
            try check(scene.bounds.contains(region) && !region.isEmpty, "invalid \(name) sample \(region)")
            let raw = open.highlights(region, ink: view.look.palette.ink)
            let lit = reading.highlights(region, ink: view.look.palette.ink)
            samples.append((name, raw.peak, lit.peak, lit.contrast))
        }
        FileHandle.standardError.write(Data("雨夜 P95 原景/控件下/文字对比 \(samples)\n".utf8))
        for (name, raw, lit, contrast) in samples {
            try check(lit < raw && lit <= 110, "\(name) highlight \(lit) of \(raw)")
            try check(contrast >= 4.5, "\(name) text contrast \(contrast)")
        }
        let windows = CGRect(x: editor.maxX + 82, y: copy.minY, width: 86, height: 250)
        let puddle = CGRect(x: editor.maxX + 3, y: send.minY, width: 108, height: 30)
        for region in [windows, puddle] {
            try check(open.highlights(region, ink: view.look.palette.ink).peak > 120 &&
                      reading.difference(open, region, threshold: 3) == 0, "exterior lights lost \(region)")
        }
        view.toggleSidebar()
        view.layoutSubtreeIfNeeded()
        let collapsed = try Pixels.capture(scene)
        let oldSend = CGRect(x: send.midX - 5, y: send.midY - 5, width: 10, height: 10)
        try check(view.sidebar.isHidden && !view.editor.frame.intersects(oldSend), "unchanged rail or editor geometry")
        for vacated in [regions[0].1, oldSend] {
            try check(collapsed.difference(open, vacated, threshold: 3) == 0, "light stayed under old panel \(vacated)")
        }
        return regions.map(\.0)
    }
}
