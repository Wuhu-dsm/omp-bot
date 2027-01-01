import AppKit
import SwiftUI
import OmpClient

extension ShellChecks {
    static func performSidebarOption(_ title: String, in view: Workspace) throws {
        let menu = view.sidebar.optionsMenu()
        guard let item = menu.item(withTitle: title), let action = item.action, item.isEnabled else {
            throw InspectionFailure("missing accessible menu item \(title)")
        }
        try check(NSApp.sendAction(action, to: item.target, from: item), "menu item dropped \(title)")
    }

    static func checkHeading(_ view: Workspace, expanded: Bool) throws {
        let rail = view.rail
        let narrow = view.bounds.width < 840
        try check(view.sidebar.isHidden != expanded && rail.isHidden == (narrow && !expanded),
                  "inconsistent navigation at \(view.bounds.width)")
        if rail.isHidden {
            let opener = view.strip.openSide
            try check(!opener.isHiddenOrHasHiddenAncestor && opener.isEnabled && !opener.bounds.isEmpty &&
                      opener.accessibilityLabel()?.isEmpty == false, "narrow window lost its navigation button")
            return
        }
        try check(rail.frame.width == 78 && rail.portraitFrame.size == NSSize(width: 48, height: 48) &&
                  rail.frame.maxY == view.status.frame.minY && !rail.subviews.contains { $0 is CatboyView },
                  "missing navigation rail or duplicate portrait")
        let palette = view.look.palette
        try check(rail.layer?.backgroundColor == palette.stock.cgColor && palette.stock != palette.panel,
                  "rail selection indistinguishable from canvas")
        let icons = [rail.chat, rail.search, rail.activity].compactMap { control in
            control.subviews.compactMap { ($0 as? NianGaoRailIcon)?.icon }.first
        }
        try check(icons == [.chat, .search, .activity], "navigation no longer matches the conversation controls")
        let controls: [NSView] = [rail.chat, rail.search, rail.activity, rail.theme, rail.more]
        for control in controls {
            let rect = control.convert(control.bounds, to: rail)
            let point = control.convert(NSPoint(x: control.bounds.midX, y: control.bounds.midY), to: view.superview)
            let hit = view.hitTest(point)
            try check(rail.bounds.contains(rect) && !control.isHiddenOrHasHiddenAncestor &&
                      rect.width >= 44 && rect.height >= 44 && control.accessibilityLabel()?.isEmpty == false,
                      "inaccessible navigation control \(control) at \(rect)")
            try check(hit === control || hit?.isDescendant(of: control) == true,
                      "navigation hit escaped to \(String(describing: hit))")
        }
        let controlsByY = controls.map { $0.convert($0.bounds, to: rail) }.sorted { $0.minY < $1.minY }
        try check(zip(controlsByY, controlsByY.dropFirst()).allSatisfy { $0.maxY <= $1.minY },
                  "overlapping navigation controls")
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
        let strip = view.strip
        let editor = view.editor, location = editor.location
        if view.state.welcome {
            let project = editor.workspace, branch = editor.branch
            let label = project.subviews.compactMap { $0 as? NSTextField }.first
            let controls = strip.subviews.filter { $0 is NSButton && !$0.isHidden }
            let full = "工作位置，本机，\(project.value)，\(branch.value)"
            try check(location.superview === strip && !location.isHiddenOrHasHiddenAncestor &&
                      location.frame.height == 36 && abs(location.frame.midY - strip.bounds.midY) <= 0.5 &&
                      strip.bounds.contains(location.frame) && controls.allSatisfy { !location.frame.intersects($0.frame) },
                      "missing, duplicate or clipped welcome location \(location.frame) in \(strip.bounds)")
            try check(project.superview === location && !project.isHidden && project.bounds.width > 22 &&
                      location.bounds.contains(project.frame) && label?.lineBreakMode == .byTruncatingMiddle &&
                      label?.font == view.look.font(strip.bounds.width > 590 ? .bodyStrong : .labelStrong) &&
                      location.disclosure.accessibilityLabel() == full, "lost project title or full work location")
            if strip.bounds.width >= 410 {
                try check(branch.superview === location && !branch.isHidden && project.frame.maxX < branch.frame.minX &&
                          location.bounds.contains(branch.frame), "project collided with branch or hid it")
                if strip.bounds.width >= 760 && project.idealWidth + branch.idealWidth <= 380 {
                    try check(project.bounds.width >= project.idealWidth && branch.bounds.width >= branch.idealWidth,
                              "short workspace or branch truncated despite available title space")
                }
            }
            return
        }
        try check(location.isHidden && !location.isExpanded, "welcome controls survived in the conversation")
        if let selected = view.state.selected {
            try check(view.window?.title == "catboy · 夜雨 \(selected)", "lost the native window title")
        }
        let menu = strip.more
        let opener = strip.openSide
        try check(!opener.isHidden && !menu.isHidden && strip.bounds.contains(opener.frame) &&
                  strip.bounds.contains(menu.frame) && !opener.frame.intersects(menu.frame),
                  "conversation lost the sidebar or menu button")
        try check(!strip.subviews.contains { $0 is NSTextField && !$0.isHidden },
                  "window title was repeated in the conversation")
        let options = view.sidebar.optionsMenu()
        try check(options.items.contains { $0.title == "查看用量" && $0.action != nil } &&
                  options.items.contains { $0.title == "会话动态" && $0.action != nil },
                  "secondary controls missing from the native menu")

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
                try check(floor.isHidden && floor.frame.minY == CGFloat(h) && floor.frame.height == 0,
                          "diagnostics unexpectedly reserve a footer")
                try check(!view.cat.isHidden && view.cat.frame.height >= 44 && view.cat.frame.maxY < view.editor.frame.minY,
                          "cat overlap \(view.cat.frame) / \(view.editor.frame)")
                try check(view.editor.frame.maxY <= view.card.frame.minY && view.card.frame.maxY <= floor.frame.minY,
                          "composer overlap")
                try check(view.sidebar.frame.maxX == (w < 840 ? 0 : 320), "automatic sidebar at \(w): \(view.sidebar.frame)")
                view.toggleInspector()
                view.layoutSubtreeIfNeeded()
            }
            try check(view.handle(key(11, "b", .control)), "Ctrl+B")
            view.layoutSubtreeIfNeeded()
            try check(view.sidebar.frame.maxX == (w < 840 ? 320 : 78), "sidebar toggle")
            if w >= 840 { try checkPath(view) }
            try checkHeading(view, expanded: w < 840)
            view.rail.chat.performClick(nil)
            view.layoutSubtreeIfNeeded()
            try check(view.sidebar.isHidden == (w < 840), "toggle action")
            try checkHeading(view, expanded: w >= 840)
            if w < 840 {
                view.strip.openSide.performClick(nil)
                view.layoutSubtreeIfNeeded()
                try checkHeading(view, expanded: true)
            }
            try performSidebarOption("新建会话", in: view)
            if w >= 840 { try performSidebarOption("新建窗口", in: view) }
            if w < 840 && !view.sidebar.isHidden {
                view.dismissOverlay()
                view.layoutSubtreeIfNeeded()
            }
            widths.append(Int(view.status.bounds.width))
            view.look.toggleTheme()
        }
        try check(homes == 3 && windows == 2, "heading actions")
        var chat = try state()
        chat.selected = "A"
        chat.rights = .edit
        chat.canSend = false
        view.update(chat)
        view.list([], titles: ["A": "夜雨 A"])
        resize(view, 1160, 760)
        let inset = DesktopMetrics.transcriptSideInset
        try check(view.transcript.frame.width == view.editor.frame.width - 2 * inset &&
                  view.transcript.frame.minX == view.editor.frame.minX + inset,
                  "transcript does not share the composer's center and reference inset")
        try check(view.editor.frame.maxY == view.bounds.height - 16,
                  "composer does not float 16 points above the window edge")
        try performSidebarOption("查看用量", in: view)
        try check(view.status.overlay != nil, "native submenu did not open usage")
        view.status.closeUsage()
        let stop = view.strip.stop
        var cancelled = 0
        view.editor.onCancel = { cancelled += 1 }
        chat.active = try JSONDecoder().decode(Run.self, from: Data(
            #"{"id":"open-stop","conversation":"A","seq":1,"state":"running"}"#.utf8))
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        try check(!stop.isHidden && stop.accessibilityPerformPress() && cancelled == 1,
                  "top button did not use the current run's stop action")
        chat.active = nil
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        try check(stop.isHidden && !stop.accessibilityPerformPress() && cancelled == 1,
                  "top button still exposes a finished run")
        view.editor.onCancel = nil
        for mode: DesktopTheme.Mode in [.light, .dark] {
            view.look.setTheme(mode)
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
        view.look.toggleMotion()
        chat.approval = .approve(token: "paused", description: "需要确认")
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        try check(!view.card.isHiddenOrHasHiddenAncestor && !view.card.covered && !view.look.motion,
                  "approval hidden with motion disabled")
        try check(view.card.state == chat.approval && view.card.buttons.first?.isEnabled == false,
                  "resumed without approval guard")
        let card = view.card
        let actions = Array(card.buttons.prefix(2))
        func targets() -> [NSRect] { actions.map { $0.convert($0.bounds, to: view) } }
        let fixed = targets()
        try check(actions.count == 2 && card.notice == 184 && !card.disclosure.isHiddenOrHasHiddenAncestor &&
                  card.disclosure.accessibilityLabel() == "收起请求详情", "approval details not expanded")
        for notice: CGFloat in [108, 184] {
            card.disclosure.performClick(nil)
            view.layoutSubtreeIfNeeded()
            let label = notice == 108 ? "展开请求详情" : "收起请求详情"
            try check(card.notice == notice && card.disclosure.accessibilityLabel() == label &&
                      fixed == targets() && !actions[0].isEnabled && actions[1].isEnabled,
                      "folding approval details moved an action or bypassed the guard")
        }
        view.look.setTheme(.light)
        chat.canApprove = true
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        let button = card.buttons[0]
        guard let window = view.window, button.isEnabled else { throw InspectionFailure("missing approval button") }
        let sample = NSPoint(x: 6, y: button.bounds.midY)
        func pointer(_ type: NSEvent.EventType) throws {
            guard let event = NSEvent.enterExitEvent(with: type, location: button.convert(sample, to: nil),
                  modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil,
                  eventNumber: 1, trackingNumber: 0, userData: nil) else { throw InspectionFailure("approval pointer") }
            if type == .mouseEntered { button.mouseEntered(with: event) } else { button.mouseExited(with: event) }
        }
        let idle = try sampleColor(in: button, at: sample)
        try pointer(.mouseEntered)
        let hover = try sampleColor(in: button, at: sample)
        button.isHighlighted = true
        let down = try sampleColor(in: button, at: sample)
        button.isHighlighted = false
        try pointer(.mouseExited)
        let restored = try sampleColor(in: button, at: sample)
        try check(hover.blueComponent < idle.blueComponent && down.blueComponent < hover.blueComponent &&
                  idle.matches(restored),
                  "light approval hover and press need distinct darkening: \(idle) → \(hover) → \(down)")
        return widths
    }

    static func materials(_ view: Workspace) async throws -> [String] {
        resize(view, 1280, 820)
        view.update(try state())
        view.layoutSubtreeIfNeeded()
        try check(view.sidebar.frame.minX == 78 && view.sidebar.frame.width == 242,
                  "expected 78 pt rail followed by 242 pt sessions, got \(view.sidebar.frame)")
        try checkDivider(view)
        view.toggleInspector()
        view.layoutSubtreeIfNeeded()
        let rails = view.sidebar.superview!.subviews.filter { $0 is Sidebar || $0 is Inspector }
        let panels = rails.flatMap(\.subviews).compactMap { $0 as? Panel }
        try check(rails.count == 2 && panels.count == 1 && panels[0].superview is Inspector, "duplicate or missing rail")
        for rail in rails {
            let box = rail.convert(rail.bounds, to: view)
            if rail === view.sidebar {
                try check(box.minX == 78 && box.maxY == view.status.frame.minY,
                          "detached conversation block: \(box)")
                continue
            }
            let inset = view.bounds.width - box.maxX
            try check(inset == 0 && box.minY == 0 && box.width == 360 && box.maxY == view.status.frame.minY,
                      "inspector detached from edge or status bar: \(box)")
        }
        var seen = [String]()
        for mode: DesktopTheme.Mode in [.light, .dark] {
            view.look.setTheme(mode)
            for reduced in [false, true] {
                view.layoutSubtreeIfNeeded()
                let blur = !reduced && !NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency &&
                    !NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
                try check(view.look.reduceTransparency == reduced && view.look.allowsMenuBlur == blur &&
                          view.look.palette.allowsMenuBlur == blur, "wrong accessibility policy \(mode) / \(reduced)")
                try checkBase(view)
                try checkNavigation(view)
                let panel = panels[0]
                guard let real = panel.subviews.first as? DesktopHost, let layer = panel.layer else {
                    throw InspectionFailure("missing drawer surface")
                }
                try check(panel.subviews == [real] && !real.isHiddenOrHasHiddenAncestor && real.frame == panel.bounds,
                          "missing, stacked or clipped drawer material")
                let palette = view.look.palette
                try check(real.paintedColor?.matches(palette.stock) == true &&
                          contrast(palette.secondary, palette.stock) >= 4.5, "drawer base or contrast")
                try check(real.radius == 0 && layer.cornerRadius == 0 && layer.shadowOpacity == 0 &&
                          panel.ambient.shadowOpacity == 0 && panel.contact.shadowOpacity == 0 &&
                          real.layer?.sublayers?.contains(where: {
                              $0.frame.width == 1 && $0.frame.height == panel.bounds.height &&
                              $0.backgroundColor == palette.line.cgColor
                          }) == true, "missing inspector separator or stale floating edge")
                let border = palette.highContrast ? DesktopStroke.contrast : DesktopStroke.none
                try check(layer.borderWidth == border, "missing contrast edge or extra outline")
                view.look.toggleTransparency()
            }
            try await checkChrome(view)
            seen.append(view.look.isDark ? "dark" : "light")
        }
        view.list([], titles: [:])
        try check(view.window?.title == "catboy · 新建会话", "wrong app title")
        view.toggleInspector()
        resize(view, 640, 480)
        try checkNavigation(view)
        view.strip.openSide.performClick(nil)
        view.layoutSubtreeIfNeeded()
        try checkNavigation(view)
        try await checkChrome(view)
        return seen
    }

    static func checkBase(_ view: Workspace) throws {
        let stock = view.look.palette.stock
        try check(stock.alphaComponent == 1 && view.layer?.backgroundColor == stock.cgColor,
                  "workspace does not use the opaque theme base")
        try check(view.subviews.first === view.backdrop && view.layer?.contents == nil,
                  "unexpected background behind workspace")
    }

    static func checkNavigation(_ view: Workspace) throws {
        let palette = view.look.palette
        try checkHeading(view, expanded: !view.sidebar.isHidden)
        try check(view.status.isHidden && view.status.frame.minY == view.bounds.height,
                  "diagnostics should not occupy the workspace")
        if view.sidebar.isHidden {
            try check(view.sidebar.frame.maxX == (view.bounds.width < 840 ? 0 : 78), "collapsed sidebar remnant")
        } else {
            try check(view.sidebar.frame.minX == view.rail.frame.maxX && view.sidebar.frame.maxY == view.status.frame.minY &&
                      view.sidebar.layer?.backgroundColor == palette.stock.cgColor && palette.stock.alphaComponent == 1,
                      "stale or separated navigation")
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
        let filter = sidebar.filter
        let placeholder = filter.placeholderAttributedString?.string ?? filter.placeholderString
        try check(!filter.isHiddenOrHasHiddenAncestor && placeholder == "搜索" &&
                  filter.frame.maxY <= host.frame.minY && sidebar.bounds.contains(filter.frame),
                  "missing or overlapping session search \(filter.frame) in \(sidebar.bounds), list \(host.frame), \(placeholder ?? "-")")
        guard !host.isHiddenOrHasHiddenAncestor, host.frame.minY == 60 && host.frame.maxY <= sidebar.bounds.maxY,
              let list = findList(host), !list.isHiddenOrHasHiddenAncestor else {
            throw InspectionFailure("missing sidebar or conversation list")
        }
        let strip = view.strip
        let buttons = strip.subviews.compactMap { $0 as? NSButton }.filter { !$0.isHiddenOrHasHiddenAncestor }
        try check(buttons.allSatisfy { !$0.bounds.isEmpty && strip.bounds.contains($0.frame) &&
                  $0.accessibilityLabel()?.isEmpty == false }, "missing control label or frame")
        let theme = view.rail.theme
        try check(theme.image != nil && theme.toolTip == "切换明暗主题" && !theme.isHiddenOrHasHiddenAncestor,
                  "missing rail theme icon or help")
        let area = list.convert(list.bounds, to: host)
        try check(area.minY == 0 && area.maxY <= host.bounds.maxY && area.height >= 72,
                  "session list overlaps search or is clipped")
        let scale = CGFloat(empty.pixelsWide) / host.bounds.width
        func pixel(_ image: NSBitmapImageRep, _ x: Int, _ y: Int) -> SIMD4<Float> {
            image.colorAt(x: Int(CGFloat(x) * scale), y: Int(CGFloat(y) * scale))?.rgba ?? .zero
        }
        func visible(_ image: NSBitmapImageRep, x: Range<Int>, y: Range<Int>) -> Bool {
            let background = view.look.palette.stock.rgba
            for x in x {
                for y in y {
                    let sample = pixel(image, x, y)
                    let diff = sample - background
                    if sample.w > 0.35 && (diff * diff).sum() > 0.045 { return true }
                }
            }
            return false
        }
        let first = Int(area.minY) + 18
        try check(visible(empty, x: 14..<218, y: Int(area.minY)..<Int(area.maxY)),
                  "missing conversation empty state")
        try checkHeading(view, expanded: true)
        view.list([], titles: [:])
        try check(view.window?.title.hasPrefix("catboy · ") == true, "window brand")
        for button in buttons { try checkHover(button) }
        guard view.window?.makeFirstResponder(host) == true,
              let focus = view.window?.firstResponder as? NSView, focus.isDescendant(of: sidebar) else {
            throw InspectionFailure("sidebar cannot take focus")
        }
        try check(!view.handle(key(49, " ")) && !view.handle(key(124, "\u{f703}")), "workspace intercepted sidebar keys")
        view.window?.makeFirstResponder(nil)

        // Inspect the settled selection without relying on animation duration or a visible window.
        let motion = view.look.motion
        if motion { view.look.toggleMotion() }
        let original = (sidebar.onSelect, sidebar.onTitle, sidebar.onSettings)
        defer {
            (sidebar.onSelect, sidebar.onTitle, sidebar.onSettings) = original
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
        var settingsOpened = false
        sidebar.onSettings = { settingsOpened = true }
        sidebar.isHidden = true
        sidebar.update(rows, current: "q0", names: names)
        host.layoutSubtreeIfNeeded()
        try check(requests.isEmpty, "read titles while collapsed")
        sidebar.isHidden = false
        let a = try image()
        try check(host.rootView.rowTitle(for: "q2") == "你好" && host.rootView.rowTitle(for: "q3") == "你好" &&
                  host.rootView.rowTitle(for: "q1") == "第二个会话" && host.rootView.rowTitle(for: "q4") == "会话",
                  "a session label exposed a technical identifier")
        let before = requests
        host.rootView.select("q1")
        try performSidebarOption("外观设置", in: view)
        let b = try image()
        let content = host.rootView
        try check(content.filtered("你好").map(\.conversation) == ["q2", "q3"] &&
                  content.filtered("q1").contains { $0.conversation == "q1" } &&
                  content.filtered("没有这样的会话").isEmpty && content.filtered("").count == 80,
                  "loaded session search confused titles, identifiers or empty results")
        let mark = Int(area.maxX) - 23
        try check(sidebar.host === host && findList(host) === list && settingsOpened &&
                  content.current == "q1" && pixel(a, 18, first) != pixel(b, 18, first) &&
                  pixel(a, 18, first + 48) != pixel(b, 18, first + 48) &&
                  visible(a, x: (mark - 16)..<(mark + 12), y: (first - 9)..<(first + 9)),
                  "lost list, settings, selected row or run state with long title")
        let missing = Set(rows.prefix(Int(ceil(area.height / 48))).map(\.conversation)).subtracting(names.keys)
        try check(Set(before) == missing && before.count == missing.count && before == requests,
                  "unexpected title requests \(before) -> \(requests)")
        guard let doc = list.documentView else { throw InspectionFailure("missing conversation scroll content") }
        // Let the selection task for the existing second row finish before scrolling by hand.
        try await Task.sleep(for: .milliseconds(30))
        doc.scrollToVisible(NSRect(x: 0, y: doc.bounds.maxY - 2, width: 10, height: 2))
        // Offscreen windows materialize newly visible SwiftUI rows when drawn.
        _ = try image()
        try check(list.documentVisibleRect.minY > area.height, "conversation list did not scroll: \(list.documentVisibleRect)")
        try await frame(view, "last conversation title never requested on scroll") {
            list.documentVisibleRect.minY > area.height && requests.contains("q79")
        }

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
        guard let window = view.window, window.makeFirstResponder(filter), sidebar.filtering else {
            throw InspectionFailure("session filter did not take keyboard focus")
        }
        var chosen = [String]()
        sidebar.onSelect = { chosen.append($0) }
        func search(_ query: String) throws {
            guard let input = filter.currentEditor() as? NSTextView else { throw InspectionFailure("no field editor") }
            let range = NSRange(location: 0, length: input.string.utf16.count)
            input.insertText(query, replacementRange: range)
            host.layoutSubtreeIfNeeded()
            try check(host.rootView.query == query, "search field disconnected from the session list")
        }
        try search("没有这样的会话")
        try check(view.handle(key(36, "\r")) && chosen.isEmpty, "empty search opened a session")
        try search("你好")
        guard let input = filter.currentEditor() as? NSTextView else { throw InspectionFailure("lost field editor") }
        input.setMarkedText("ni", selectedRange: .init(location: 2, length: 0), replacementRange: input.selectedRange())
        try check(input.hasMarkedText(), "missing session filter composition")
        for event in [key(53, "\u{1b}"), key(36, "\r"), key(125, ""), key(126, "")] {
            try check(!view.handle(event) && input.hasMarkedText() && chosen.isEmpty, "filter intercepted composition")
        }
        input.unmarkText()
        try search("你好")
        for flags: NSEvent.ModifierFlags in [.control, .option, .shift, .command] {
            _ = view.handle(key(36, "\r", flags))
            try check(chosen.isEmpty && host.rootView.query == "你好", "modified return opened a session")
        }
        try check(view.handle(key(125, "")) && view.handle(key(125, "")) &&
                  view.handle(key(36, "\r", repeated: true)) && chosen.isEmpty, "repeated return selected a session")
        try check(view.handle(key(36, "\r")) && chosen == ["q3"], "duplicate title routed to the wrong session")
        try check(view.handle(key(53, "")) && host.rootView.query.isEmpty, "Escape did not clear the filter")
        try performSidebarOption("折叠会话列表", in: view)
        try check(!host.rootView.expanded && host.rootView.visibleRuns.isEmpty &&
                  view.handle(key(36, "\r")) && chosen == ["q3"], "Return selected a hidden session")
        try performSidebarOption("展开会话列表", in: view)
        try search("你好")
        try check(view.handle(key(125, "")), "cannot select filtered row")
        sidebar.update(rows.filter { $0.conversation != "q2" }, current: nil, names: names)
        try check(view.handle(key(36, "\r")) && chosen == ["q3"], "Return fell through a removed match")
        if view.showInspector && view.bounds.width == 1280 {
            resize(view, 1000, 820)
            guard let focus = window.firstResponder as? NSView, focus.isDescendant(of: view.inspector),
                  !sidebar.filtering else { throw InspectionFailure("covered session filter kept keyboard focus") }
            window.sendEvent(key(36, "\r"))
            window.sendEvent(key(53, "\u{1b}"))
            view.layoutSubtreeIfNeeded()
            try check(!view.showInspector && host.rootView.query == "你好" && chosen == ["q3"],
                      "overlay Escape cleared the query or Return selected an obscured session")
            resize(view, 1280, 820)
            view.toggleInspector()
            view.layoutSubtreeIfNeeded()
        }
        if !sidebar.filtering { _ = window.makeFirstResponder(filter) }
        try check(view.handle(key(53, "")) && host.rootView.query.isEmpty, "query leaked to the next window state")
        window.makeFirstResponder(nil)
    }

    static func checkFilteredApproval(_ view: Workspace) throws {
        resize(view, 1100, 680)
        var active = try state()
        active.selected = "approval"
        active.rights = .edit
        active.canApprove = true
        let card = view.card
        var answers = [Choice](), opened = [String]()
        card.onChoice = { answers.append($0) }
        view.sidebar.onSelect = { opened.append($0) }
        let run = try JSONDecoder().decode(Run.self, from: Data(
            #"{"id":"another","conversation":"other","seq":2,"state":"completed"}"#.utf8))
        view.list([run], titles: ["other": "另一会话"])
        for (index, accept) in [key(12, "q", .control), key(36, "\r", .control)].enumerated() {
            let token = "filter-\(index)"
            active.approval = .approve(token: token, description: "bash\nprintf test", session: true)
            view.update(active)
            view.layoutSubtreeIfNeeded()
            guard let window = view.window, !view.sidebar.isHidden, !card.covered, card.buttons.first?.isEnabled == true,
                  window.makeFirstResponder(view.sidebar.filter), view.sidebar.filtering else {
                throw InspectionFailure("missing live approval beside a focused session filter")
            }
            let before = answers
            let scope = key(31, "o", .control)
            window.sendEvent(scope)
            try check(card.notice == 184 && answers == before, "Ctrl O changed approval scope from the session filter")
            if accept.keyCode == 36 { _ = window.performKeyEquivalent(with: accept) }
            window.sendEvent(accept)
            try check(answers == before && opened.isEmpty && view.sidebar.filtering,
                      "session filter approved a tool or switched conversation")
            try check(window.makeFirstResponder(view.editor.input), "editor did not regain focus after filtering")
            for event in [key(53, "\u{1b}"), key(11, "b", .command), scope, accept] {
                try interruptResize(view, with: event)
                try check(answers == before && card.notice == 184 && view.showSidebar,
                          "interrupted resize answered a request or changed approval scope")
            }
            window.sendEvent(scope)
            try check(card.notice == 224 && answers == before, "Ctrl O lost scope control in editor")
            window.sendEvent(accept)
            try check(answers == before + [.respond(.once, token)], "editor approval stopped working")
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
        func pixels() throws -> [SIMD4<Float>] {
            guard let image = button.bitmapImageRepForCachingDisplay(in: button.bounds) else {
                throw InspectionFailure("missing hover surface")
            }
            button.cacheDisplay(in: button.bounds, to: image)
            var sample = [SIMD4<Float>]()
            for x in stride(from: 2, to: image.pixelsWide, by: 5) {
                for y in stride(from: 2, to: image.pixelsHigh, by: 5) {
                    if let pixel = image.colorAt(x: x, y: y) { sample.append(pixel.rgba) }
                }
            }
            return sample
        }
        // Typing can enable Send without a second pointer entry.
        var resumed: [SIMD4<Float>]?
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
        view.look.setTheme(.dark)
        view.update(try state())
        view.editor.replace("保留我的草稿")
        view.toggleSidebar()
        try performSidebarOption("外观设置", in: view)
        view.layoutSubtreeIfNeeded()
        guard let inspector = view.sidebar.superview?.subviews.compactMap({ $0 as? Inspector }).first,
              !inspector.isHidden else { throw InspectionFailure("settings did not open") }
        func descendants(_ parent: NSView) -> [NSView] {
            parent.subviews + parent.subviews.flatMap(descendants)
        }
        func switches(in scroll: NSScrollView) -> [NSSwitch] {
            guard let document = scroll.documentView else { return [] }
            return descendants(document).compactMap { $0 as? NSSwitch }.sorted {
                $0.convert($0.bounds, to: document).minY < $1.convert($1.bounds, to: document).minY
            }
        }
        func appearanceScroll() throws -> NSScrollView {
            guard let scroll = descendants(inspector.host).compactMap({ $0 as? NSScrollView }).first(where: {
                !$0.isHiddenOrHasHiddenAncestor && switches(in: $0).count == 2
            }), let doc = scroll.documentView, doc.frame.width <= scroll.contentSize.width + 1 else {
                throw InspectionFailure("missing appearance viewport or clipped controls")
            }
            return scroll
        }
        try await frame(view, "native appearance controls did not mount") { (try? appearanceScroll()) != nil }
        let theme = view.rail.theme
        let options = view.strip.more
        var modes = [String]()
        func inspectTheme(_ dark: Bool) throws {
            view.layoutSubtreeIfNeeded()
            let content = inspector.host.rootView
            try check(!inspector.isHidden && content.showingAppearance && content.appearance.buttons.dark == dark,
                      "open drawer selection did not follow theme")
            try check(view.look.isDark == dark && content.appearance.palette.stock == view.look.palette.stock,
                      "stale drawer palette")
            try check(theme.accessibilityValue() as? String == (dark ? "深色" : "浅色") &&
                      view.sidebar.optionsMenu().item(withTitle: dark ? "切换到浅色" : "切换到深色")?.action != nil,
                      "stale theme value or missing compact menu action")
            try checkBase(view)
            try check(view.editor.input.string == "保留我的草稿", "theme change discarded draft")
            modes.append(view.look.isDark ? "dark" : "light")
        }
        try inspectTheme(true)
        inspector.host.rootView.appearance.buttons.select(.light)
        try inspectTheme(false)
        try performSidebarOption("切换到深色", in: view)
        try inspectTheme(true)
        do {
            // Hidden windows have no system AX client. Enable the tree locally for the
            // mounted inspector's content, preserving its model, callbacks and viewport.
            let host = NSHostingView(rootView: inspector.host.rootView.environment(\.accessibilityEnabled, true))
            host.matchContainer()
            host.frame = inspector.host.frame
            inspector.addSubview(host)
            defer { host.removeFromSuperview() }
            for (label, coat) in [("蓝灰睡衣", NianGaoCoat.blue), ("可可睡衣", .cocoa)] {
                host.layoutSubtreeIfNeeded()
                guard let button = panelControl(in: host, named: label, enabled: true),
                      button.accessibilityRole?() == .button else {
                    throw InspectionFailure("missing accessible outfit selection " + label)
                }
                try check(button.accessibilityPerformPress?() == true && view.look.coat == coat,
                          "reachable outfit did not change the avatar " + label)
            }
        }
        try await frame(view, "appearance viewport did not settle after theme changes") { (try? appearanceScroll()) != nil }
        let viewport = try appearanceScroll()
        let toggles = switches(in: viewport)
        let edges = toggles.map { $0.convert($0.bounds, to: viewport.documentView).maxX }
        try check(toggles.count == 2 && edges.allSatisfy { abs($0 - edges[0]) <= 1 },
                  "appearance switches: \(toggles.count), edges \(edges), viewport \(viewport.contentSize)")
        toggles[0].scrollToVisible(toggles[0].bounds)
        try check(view.window?.makeFirstResponder(inspector.host) == true && !view.handle(key(49, " "))
                  && !view.handle(key(124, "\u{f703}")), "workspace intercepted drawer keys")
        try check(view.window?.makeFirstResponder(toggles[0]) == true && view.window?.firstResponder === toggles[0],
                  "cannot focus a drawer switch")
        try check(!view.handle(key(49, " ")) && !view.handle(key(124, "\u{f703}")) && view.look.motion
                  && view.look.isDark, "drawer navigation changed theme")
        guard view.window?.makeFirstResponder(options) == true,
              let focus = view.window?.firstResponder as? NSView,
              focus === options || focus.isDescendant(of: options) else {
            throw InspectionFailure("no heading focus \(String(describing: view.window?.firstResponder))")
        }
        try check(!view.handle(key(49, " ")) && !view.handle(key(124, "\u{f703}")) && view.look.motion
                  && view.look.isDark, "heading navigation changed theme")
        view.window?.makeFirstResponder(nil)
        for event in [key(49, " "), key(14, "e"), key(18, "1"), key(19, "2"), key(20, "3"),
                      key(123, "\u{f702}"), key(124, "\u{f703}")] {
            try check(!view.handle(event), "obsolete workspace shortcut \(event.keyCode)")
        }
        for i in [0, 1] {
            let scroll = try appearanceScroll()
            let controls = switches(in: scroll)
            try check(controls.count == 2, "missing native switches")
            let toggle = controls[i]
            toggle.scrollToVisible(toggle.bounds)
            view.layoutSubtreeIfNeeded()
            let box = toggle.convert(toggle.bounds, to: view)
            try check(!toggle.isHiddenOrHasHiddenAncestor && view.bounds.contains(box)
                      && scroll.contentView.convert(scroll.contentView.bounds, to: view).insetBy(dx: -1, dy: -1).contains(box)
                      && (!box.intersects(view.editor.frame) || view.editor.covered), "toggle clipped or covered editor \(box)")
            let wasOn = toggle.state
            toggle.performClick(nil)
            view.layoutSubtreeIfNeeded()
            try check(wasOn != toggle.state, "switch did not change state \(i)")
        }
        try check(!view.look.motion && view.look.reduceTransparency && !inspector.host.rootView.appearance.palette.allowsMenuBlur,
                  "motion / transparency did not take effect")
        view.toggleInspector()
        view.layoutSubtreeIfNeeded()
        try check(!inspector.host.rootView.showingAppearance && !inspector.isHidden &&
                  !descendants(inspector.host).contains(where: { $0 is NSSwitch }), "drawer overlap")
        let line = TranscriptLine(id: "visible", role: "user", text: "本会话里的问题", thinking: nil)
        inspector.updateActivity(lines: [line], usage: nil, provider: nil)
        var selected = [String]()
        let old = inspector.onReveal
        inspector.onReveal = { selected.append($0) }
        inspector.host.rootView.navigate(.sessions)
        let history = inspector.host.rootView
        try check(inspector.page == .sessions && history.feed.messages.map(\.entry) == [line.id],
                  "profiles should show only the current conversation's messages")
        history.reveal(line.id)
        inspector.onReveal = old
        try check(selected == [line.id], "inspector dropped the message destination")
        inspector.host.rootView.navigate(.approval)
        var offline = try state()
        offline.connected = false
        offline.service = nil
        view.update(offline)
        let details = inspector.host.rootView.details
        try check(inspector.page == .approval && !details.waiting && !details.connected &&
                  !details.canStop && !details.canForget && details.service == "未连接",
                  "disconnected inspector offers service actions or approval")
        view.update(try state())
        inspector.host.rootView.navigate(.activity)
        view.toggleInspector()
        view.layoutSubtreeIfNeeded()
        try check(view.editor.input.string == "保留我的草稿" && view.look.isDark,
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
        return modes
    }
}
